import { effortFor, type FileDiff, type PermissionMode, type ThreadEvent, type ToolKind } from "@mugen/contracts";
import { join } from "node:path";
import { AcpConnection } from "./acp.ts";
import { installCandidates, parseVersion, run, versionAtLeast } from "./cli.ts";
import { getProviderSettings } from "./settings.ts";
import type { AdapterEvent, ProviderAdapter, TurnInput } from "./types.ts";

// Antigravity runs through its official ACP server, `agy acp`, which uses the
// Google sign-in the user made in Antigravity. Mugen never sees that token.

/** First release that serves every ACP client, not only allowlisted editors. */
export const AGY_MIN_VERSION = "1.5.1";

/**
 * Finds `agy`: the path set in Settings, then MUGEN_AGY_PATH, then the usual
 * install folders and PATH. Returns the first one that runs, with its version.
 */
export async function locateAgy(): Promise<{ bin: string; version: string | null } | null> {
  const configured = getProviderSettings("antigravity").binaryPath || process.env.MUGEN_AGY_PATH;
  const local = process.env.LOCALAPPDATA ? [join(process.env.LOCALAPPDATA, "agy", "bin")] : [];
  const list = configured ? [configured] : installCandidates("agy", local);
  for (const bin of list) {
    const result = await run(bin, ["--version"], 15_000);
    if (result.notFound) continue;
    return { bin, version: parseVersion(result.stdout + result.stderr) };
  }
  return null;
}

async function requireAgy(): Promise<string> {
  const found = await locateAgy();
  if (!found) {
    throw new Error("Antigravity CLI (agy) was not found. Install Antigravity, or set its path in Settings → Providers.");
  }
  if (!found.version || !versionAtLeast(found.version, AGY_MIN_VERSION)) {
    throw new Error(
      `Antigravity CLI ${found.version ?? "(unknown version)"} is too old for Mugen. Update it in Settings → Providers (needs ${AGY_MIN_VERSION} or newer).`,
    );
  }
  return found.bin;
}
/** Antigravity encodes effort in the model id, e.g. gemini-4-neon-high. */
function modelId(model: string, effort: TurnInput["effort"]): string {
  return `${model}-${effortFor(model, effort)}`;
}

/** Mugen access level → Antigravity mode, and the answer to its permission requests. */
const MODES: Record<PermissionMode, { mode: string; allow: boolean | "ask" }> = {
  plan: { mode: "plan", allow: false },
  // agy's default mode asks before edits and commands; Mugen passes the question on.
  default: { mode: "default", allow: "ask" },
  // "auto" approves edits and safe commands itself and asks before
  // irreversible actions, which Mugen refuses: the same contract as Claude's acceptEdits.
  acceptEdits: { mode: "auto", allow: false },
  bypassPermissions: { mode: "auto", allow: true },
};

type PermissionOption = { optionId: string; kind: string };

function textOf(content: unknown): string {
  if (!Array.isArray(content)) return "";
  return content
    .map((c: any) => (c?.content?.type === "text" ? c.content.text : c?.type === "text" ? c.text : ""))
    .filter(Boolean)
    .join("\n");
}

/** agy reports some paths as /C:/x/y; make them ordinary paths again. */
const cleanPath = (p: string) => (/^\/[A-Za-z]:\//.test(p) ? p.slice(1).replace(/\//g, "\\") : p);

/** ACP tool kinds → Mugen's. */
const KINDS: Record<string, ToolKind> = {
  read: "read",
  edit: "edit",
  delete: "edit",
  move: "edit",
  execute: "execute",
  search: "search",
  fetch: "fetch",
  think: "think",
  switch_mode: "think",
};

function diffsOf(content: unknown): FileDiff[] | undefined {
  if (!Array.isArray(content)) return undefined;
  const diffs = content
    .filter((c: any) => c?.type === "diff" && typeof c.path === "string")
    .map((c: any) => ({ path: cleanPath(c.path), oldText: c.oldText ?? null, newText: String(c.newText ?? "") }));
  return diffs.length ? diffs : undefined;
}

/** The shared fields of an ACP tool call. */
export function describeAcpTool(u: any): Extract<ThreadEvent, { kind: "tool_call" }> {
  const tool = KINDS[u?.kind] ?? "other";
  const input = u?.rawInput ?? u?.args ?? {};
  const paths: string[] = Array.isArray(u?.locations)
    ? u.locations.map((l: any) => l?.path).filter((p: unknown): p is string => typeof p === "string").map(cleanPath)
    : [];
  const command = tool === "execute" && typeof input.CommandLine === "string" ? input.CommandLine : undefined;
  const verb = tool === "read" ? "Read" : tool === "edit" ? "Edit" : null;
  const title = verb && paths[0] ? `${verb} ${paths[0]}` : (command ?? u?.title ?? u?.name ?? "Tool");
  return {
    kind: "tool_call",
    toolId: String(u?.toolCallId),
    name: u?.name ?? u?.kind ?? "tool",
    input,
    title,
    tool,
    ...(paths.length ? { paths } : {}),
    ...(command ? { command } : {}),
    ...(diffsOf(u?.content) ? { diffs: diffsOf(u?.content) } : {}),
  };
}

/** The ACP prompt blocks of a message: its images, then its text. */
export function acpPrompt(input: Pick<TurnInput, "text" | "images">): Record<string, unknown>[] {
  return [
    ...(input.images ?? []).map((i) => ({ type: "image", mimeType: i.mimeType, data: i.data })),
    ...(input.text ? [{ type: "text", text: input.text }] : []),
  ];
}

export const antigravityAdapter: ProviderAdapter = {
  id: "antigravity",

  async *runTurn(input: TurnInput): AsyncIterable<AdapterEvent> {
    const agy = await requireAgy();
    const conn = new AcpConnection(agy, ["acp"], input.cwd);
    const policy = MODES[input.permissionMode];

    // Updates arrive as callbacks; queue them so this generator can yield them in order.
    const queue: AdapterEvent[] = [];
    let wake: (() => void) | undefined;
    const push = (ev: AdapterEvent) => {
      queue.push(ev);
      wake?.();
    };

    let text = "";
    const flushText = () => {
      if (text.trim()) push({ type: "event", event: { kind: "assistant", text, model: input.model } });
      text = "";
    };
    const seenTools = new Set<string>();
    const finishedTools = new Set<string>();

    conn.onNotification = (method, params) => {
      if (method !== "session/update") return;
      const u = params?.update;
      switch (u?.sessionUpdate) {
        case "agent_message_chunk":
          if (u.content?.type === "text") {
            text += u.content.text;
            push({ type: "delta", text: u.content.text });
          }
          return;
        case "tool_call":
        case "tool_call_update": {
          const id: string = u.toolCallId;
          if (!seenTools.has(id)) {
            seenTools.add(id);
            flushText();
            push({ type: "event", event: describeAcpTool(u) });
          }
          if ((u.status === "completed" || u.status === "failed") && !finishedTools.has(id)) {
            finishedTools.add(id);
            const output =
              typeof u.rawOutput === "string" ? u.rawOutput : textOf(u.content) || (u.rawOutput ? JSON.stringify(u.rawOutput) : "");
            const diffs = diffsOf(u.content);
            push({
              type: "event",
              event: {
                kind: "tool_result",
                toolId: id,
                output,
                isError: u.status === "failed",
                ...(diffs ? { diffs } : {}),
              },
            });
          }
          return;
        }
      }
    };

    conn.onRequest = async (method, params) => {
      if (method !== "session/request_permission") throw new Error(`Not supported: ${method}`);
      const options: PermissionOption[] = params?.options ?? [];
      const pick = (kinds: string[]) => options.find((o) => kinds.includes(o.kind));
      const call = params?.toolCall ? describeAcpTool(params.toolCall) : undefined;
      if (policy.allow === "ask") {
        // Show the call before the question, as it arrives first in Claude too.
        if (call && !seenTools.has(call.toolId)) {
          seenTools.add(call.toolId);
          flushText();
          push({ type: "event", event: call });
        }
        const allow = await input.askPermission({
          ...(call ? { toolId: call.toolId } : {}),
          title: call?.title ?? "Permission request",
          tool: call?.tool ?? "other",
          ...(call?.command ? { command: call.command } : {}),
          ...(call?.paths ? { paths: call.paths } : {}),
          ...(call?.diffs ? { diffs: call.diffs } : {}),
        });
        const answer = allow ? pick(["allow_once", "allow_always"]) : pick(["reject_once", "reject_always"]);
        return answer
          ? { outcome: { outcome: "selected", optionId: answer.optionId } }
          : { outcome: { outcome: "cancelled" } };
      }
      const choice = policy.allow ? pick(["allow_once", "allow_always"]) : pick(["reject_once", "reject_always"]);
      push({
        type: "event",
        event: {
          kind: "permission",
          ...(call ? { toolId: call.toolId } : {}),
          title: call?.title ?? "Permission request",
          outcome: policy.allow ? "allowed" : "denied",
          reason: policy.allow ? "Full access" : "Not allowed by this thread's access level",
        },
      });
      return choice
        ? { outcome: { outcome: "selected", optionId: choice.optionId } }
        : { outcome: { outcome: "cancelled" } };
    };

    const started = Date.now();
    let sessionId: string | undefined;
    const onAbort = () => {
      if (sessionId) conn.notify("session/cancel", { sessionId });
    };
    input.signal.addEventListener("abort", onAbort, { once: true });

    const turn = (async () => {
      const init = await conn.request("initialize", {
        protocolVersion: 1,
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
        clientInfo: { name: "mugen", version: "0.1.0" },
      });
      if (init?.authMethods?.some((m: { id: string }) => m.id === "oauth-personal")) {
        await conn.request("authenticate", { methodId: "oauth-personal" });
      }

      if (input.resumeSessionId) {
        await conn.request("session/resume", { sessionId: input.resumeSessionId, cwd: input.cwd, mcpServers: [] });
        sessionId = input.resumeSessionId;
      } else {
        const created = await conn.request("session/new", { cwd: input.cwd, mcpServers: [] });
        sessionId = created.sessionId as string;
      }
      push({ type: "session", sessionId });

      await conn.request("session/set_mode", { sessionId, modeId: policy.mode });
      await conn.request("session/set_model", { sessionId, modelId: modelId(input.model, input.effort) });
      if (input.signal.aborted) throw new Error("Stopped");

      const result = await conn.request("session/prompt", {
        sessionId,
        prompt: acpPrompt(input),
      });
      flushText();
      const stop: string = result?.stopReason ?? "end_turn";
      push({
        type: "event",
        event: {
          kind: "turn_end",
          ok: stop === "end_turn",
          ...(stop === "end_turn" ? {} : { error: stop === "cancelled" ? "Stopped" : `Stopped: ${stop}` }),
          durationMs: Date.now() - started,
        },
      });
    })();

    let done = false;
    let failure: unknown;
    turn.then(
      () => {
        done = true;
        wake?.();
      },
      (err) => {
        failure = err;
        done = true;
        wake?.();
      },
    );

    try {
      while (true) {
        while (queue.length) yield queue.shift()!;
        if (done) break;
        await new Promise<void>((resolve) => (wake = resolve));
        wake = undefined;
      }
      if (failure) throw failure;
    } finally {
      input.signal.removeEventListener("abort", onAbort);
      await conn.close();
    }
  },
};
