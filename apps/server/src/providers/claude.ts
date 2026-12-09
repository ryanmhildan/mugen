import { query, type SDKMessage, type SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { describeClaudeTool } from "./claude-tools.ts";
import { childEnv, installCandidates } from "./cli.ts";
import { getProviderSettings } from "./settings.ts";
import type { AdapterEvent, ProviderAdapter, TurnInput } from "./types.ts";

// Mugen never reads or stores Claude credentials. The SDK runs the official
// Claude Code binary, which uses the login the user made with `claude auth login`
// (or ANTHROPIC_API_KEY if they set one).

export function toolResultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) =>
        part && typeof part === "object" && "text" in part ? String(part.text) : "",
      )
      .filter(Boolean)
      .join("\n");
  }
  return content == null ? "" : JSON.stringify(content);
}

export function* mapMessage(m: SDKMessage): Generator<AdapterEvent> {
  switch (m.type) {
    case "system":
      if (m.subtype === "init") yield { type: "session", sessionId: m.session_id };
      if (m.subtype === "compact_boundary") {
        const meta = m.compact_metadata;
        yield {
          type: "event",
          event: { kind: "compacted", trigger: meta.trigger, ...(meta.pre_tokens ? { tokensBefore: meta.pre_tokens } : {}) },
        };
      }
      return;

    case "stream_event": {
      const ev = m.event;
      if (ev.type === "content_block_delta" && ev.delta.type === "text_delta") {
        yield { type: "delta", text: ev.delta.text };
      }
      return;
    }

    case "assistant":
      for (const block of m.message.content) {
        if (block.type === "text" && block.text.trim()) {
          yield {
            type: "event",
            event: { kind: "assistant", text: block.text, model: m.message.model },
          };
        } else if (block.type === "tool_use") {
          yield {
            type: "event",
            event: {
              kind: "tool_call",
              toolId: block.id,
              name: block.name,
              input: block.input,
              ...describeClaudeTool(block.name, block.input),
            },
          };
        }
      }
      return;

    case "user": {
      const content = m.message.content;
      if (!Array.isArray(content)) return;
      for (const block of content) {
        if (block.type === "tool_result") {
          yield {
            type: "event",
            event: {
              kind: "tool_result",
              toolId: block.tool_use_id,
              output: toolResultText(block.content),
              isError: block.is_error === true,
            },
          };
        }
      }
      return;
    }

    case "result": {
      const ok = m.subtype === "success" && !m.is_error;
      yield { type: "session", sessionId: m.session_id };
      // Without an approval prompt, the access level answers every request;
      // the result lists what it refused.
      for (const d of m.permission_denials ?? []) {
        yield {
          type: "event",
          event: {
            kind: "permission",
            toolId: d.tool_use_id,
            title: describeClaudeTool(d.tool_name, d.tool_input).title,
            outcome: "denied",
            reason: "Not allowed by this thread's access level",
          },
        };
      }
      yield {
        type: "event",
        event: {
          kind: "turn_end",
          ok,
          ...(ok ? {} : { error: m.subtype === "success" ? "Turn failed" : m.subtype }),
          durationMs: m.duration_ms,
          costUsd: m.total_cost_usd,
        },
      };
      return;
    }
  }
}

/**
 * The Claude Code binary to run: the one set in Settings, else, in the desktop
 * app (which does not ship the SDK's own copy), the user's installed `claude`.
 * Undefined means the SDK's bundled binary.
 */
function claudeExecutable(): string | undefined {
  const configured = getProviderSettings("claude").binaryPath;
  if (configured) return configured;
  if (process.env.MUGEN_SYSTEM_CLAUDE === "1") return installCandidates("claude")[0];
  return undefined;
}

/**
 * A message with images, as the one user message of a streaming prompt:
 * Claude Code then gets the images as content blocks next to the text.
 */
export async function* claudeMessage(input: Pick<TurnInput, "text" | "images">): AsyncIterable<SDKUserMessage> {
  yield {
    type: "user",
    parent_tool_use_id: null,
    message: {
      role: "user",
      content: [
        ...(input.images ?? []).map((i) => ({
          type: "image" as const,
          source: { type: "base64" as const, media_type: i.mimeType, data: i.data },
        })),
        ...(input.text ? [{ type: "text" as const, text: input.text }] : []),
      ],
    },
  };
}

export const claudeAdapter: ProviderAdapter = {
  id: "claude",

  async *runTurn(input: TurnInput): AsyncIterable<AdapterEvent> {
    const abortController = new AbortController();
    input.signal.addEventListener("abort", () => abortController.abort(), { once: true });

    const stream = query({
      prompt: input.images?.length ? claudeMessage(input) : input.text,
      options: {
        cwd: input.cwd,
        model: input.model,
        effort: input.effort,
        permissionMode: input.permissionMode,
        ...(input.permissionMode === "bypassPermissions"
          ? { allowDangerouslySkipPermissions: true }
          : {}),
        ...(input.resumeSessionId ? { resume: input.resumeSessionId } : {}),
        ...(input.resumeSessionId && input.forkSession ? { forkSession: true } : {}),
        // "Ask first": Claude Code asks through this callback instead of refusing.
        ...(input.permissionMode === "default"
          ? {
              canUseTool: async (name: string, toolInput: Record<string, unknown>, opts: { toolUseID: string; title?: string; description?: string; decisionReason?: string }) => {
                const shape = describeClaudeTool(name, toolInput);
                const allow = await input.askPermission({
                  toolId: opts.toolUseID,
                  title: opts.title ?? shape.title,
                  ...(opts.description ?? opts.decisionReason ? { detail: opts.description ?? opts.decisionReason } : {}),
                  tool: shape.tool,
                  ...(shape.command ? { command: shape.command } : {}),
                  ...(shape.paths ? { paths: shape.paths } : {}),
                  ...(shape.diffs ? { diffs: shape.diffs } : {}),
                });
                return allow
                  ? { behavior: "allow" as const, updatedInput: toolInput }
                  : { behavior: "deny" as const, message: "The user declined this action." };
              },
            }
          : {}),
        includePartialMessages: true,
        systemPrompt: { type: "preset", preset: "claude_code" },
        settingSources: ["user", "project", "local"],
        abortController,
        env: childEnv(),
        ...(claudeExecutable() ? { pathToClaudeCodeExecutable: claudeExecutable() } : {}),
      },
    });

    for await (const message of stream) {
      yield* mapMessage(message);
    }
  },
};
