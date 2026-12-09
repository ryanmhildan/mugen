import type { FileDiff, PermissionMode, ProviderId, ThreadEvent, ToolKind } from "@mugen/contracts";
import { AcpConnection } from "./acp.ts";
import type { AdapterEvent, ProviderAdapter, TurnInput } from "./types.ts";

// One adapter for every agent that speaks ACP (https://agentclientprotocol.com):
// Antigravity, OpenCode, ... Each agent only says how to find it, how it signs
// in, and how Mugen's access levels and models map onto its session.

/** What sets one ACP agent apart from another. */
export interface AcpAgentSpec {
  id: ProviderId;
  /** The executable to run. Throws a message for the user when it can't be used. */
  locate(): Promise<string>;
  args: string[];
  /** Extra environment for the agent process of this turn. */
  env?(input: TurnInput): Record<string, string>;
  /** Signs in with the agent's own login, when the agent asks for one. */
  authenticate?(conn: AcpConnection, init: any): Promise<void>;
  /** Sets mode and model on the session once it exists. `session` is what session/new returned, if it ran. */
  configure(conn: AcpConnection, sessionId: string, input: TurnInput, session: any): Promise<void>;
  /**
   * How the agent's permission requests are answered at each access level:
   * allow, refuse, ask the user, or "edits" (allow reads and file edits,
   * refuse the rest, for agents that ask before every edit).
   */
  answers: Record<PermissionMode, boolean | "ask" | "edits">;
  /**
   * How an earlier session is picked up. "resume" (default) sends
   * session/resume; "auto" uses session/resume when the agent offers it, else
   * session/load, whose replay of the old conversation is not shown again.
   */
  resume?: "resume" | "auto";
  /**
   * A request to keep the changes of the whole turn (Kiro's "Review changes"),
   * sent after the edits were each allowed: kept at every level but plan.
   */
  keepsChanges?(toolCall: any): boolean;
}

type PermissionOption = { optionId: string; kind: string };

function textOf(content: unknown): string {
  if (!Array.isArray(content)) return "";
  return content
    .map((c: any) => (c?.content?.type === "text" ? c.content.text : c?.type === "text" ? c.text : ""))
    .filter(Boolean)
    .join("\n");
}

/** Some agents (agy) report paths as /C:/x/y; make them ordinary paths again. */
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
  // agy names the command CommandLine, OpenCode command.
  const line = input.CommandLine ?? input.command;
  const command = tool === "execute" && typeof line === "string" ? line : undefined;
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

const filled = (v: unknown) =>
  v !== undefined && v !== null && !(Array.isArray(v) && v.length === 0) && !(typeof v === "object" && !Array.isArray(v) && Object.keys(v as object).length === 0);

/** A tool call with a later update laid over it: empty fields never erase earlier ones, inputs add up. */
export function mergeToolCall(prev: any, u: any): any {
  const next: any = { ...(prev ?? {}) };
  for (const [k, v] of Object.entries(u ?? {})) {
    if (!filled(v)) continue;
    next[k] = k === "rawInput" && typeof v === "object" ? { ...(prev?.rawInput ?? {}), ...(v as object) } : v;
  }
  return next;
}

/**
 * The diff of a file a write tool created, which comes without diff content:
 * OpenCode's `write` gives `{filePath, content}` and says in its output
 * metadata whether the file was there before. An overwrite gets no diff,
 * because the old text is unknown.
 */
export function newFileDiff(call: any, done: any): FileDiff[] | undefined {
  const input = call?.rawInput ?? {};
  const path = input.filePath ?? input.filepath ?? input.path;
  if (done?.rawOutput?.metadata?.exists !== false || typeof path !== "string" || typeof input.content !== "string") return undefined;
  return [{ path: cleanPath(path), oldText: null, newText: input.content }];
}

/** The ACP prompt blocks of a message: its images, then its text. */
export function acpPrompt(input: Pick<TurnInput, "text" | "images">): Record<string, unknown>[] {
  return [
    ...(input.images ?? []).map((i) => ({ type: "image", mimeType: i.mimeType, data: i.data })),
    ...(input.text ? [{ type: "text", text: input.text }] : []),
  ];
}

/**
 * A turn the agent ended without producing a single token. OpenCode does this
 * when the model call fails (an old CLI, a bad key) instead of reporting it.
 */
export function silentTurn(result: any): boolean {
  return result?.usage?.outputTokens === 0;
}

export const ACP_CLIENT = {
  protocolVersion: 1,
  clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
  clientInfo: { name: "mugen", version: "0.1.0" },
};

export function acpAdapter(spec: AcpAgentSpec): ProviderAdapter {
  return {
    id: spec.id,

    async *runTurn(input: TurnInput): AsyncIterable<AdapterEvent> {
      const bin = await spec.locate();
      const conn = new AcpConnection(bin, spec.args, input.cwd, spec.env?.(input) ?? {});
      const answer = spec.answers[input.permissionMode];

      // Updates arrive as callbacks; queue them so this generator can yield them in order.
      const queue: AdapterEvent[] = [];
      let wake: (() => void) | undefined;
      const push = (ev: AdapterEvent) => {
        queue.push(ev);
        wake?.();
      };

      let text = "";
      let replied = false;
      const flushText = () => {
        if (text.trim()) push({ type: "event", event: { kind: "assistant", text, model: input.model } });
        text = "";
      };
      const seenTools = new Set<string>();
      const finishedTools = new Set<string>();
      // Every update of a call so far, merged: OpenCode opens a call empty
      // ("pending") and sends its input in the next update.
      const calls = new Map<string, any>();
      const merge = (u: any) => {
        const id = String(u.toolCallId);
        const merged = mergeToolCall(calls.get(id), u);
        calls.set(id, merged);
        return merged;
      };
      const showCall = (u: any) => {
        if (seenTools.has(String(u.toolCallId))) return;
        seenTools.add(String(u.toolCallId));
        flushText();
        push({ type: "event", event: describeAcpTool(u) });
      };

      // session/load replays the old conversation, which Mugen already shows.
      let replaying = false;
      conn.onNotification = (method, params) => {
        if (method !== "session/update" || replaying) return;
        const u = params?.update;
        switch (u?.sessionUpdate) {
          case "agent_message_chunk":
            if (u.content?.type === "text") {
              replied = true;
              text += u.content.text;
              push({ type: "delta", text: u.content.text });
            }
            return;
          case "tool_call":
          case "tool_call_update": {
            const id: string = u.toolCallId;
            replied = true;
            const call = merge(u);
            if (call.status !== "pending") showCall(call);
            if ((u.status === "completed" || u.status === "failed") && !finishedTools.has(id)) {
              finishedTools.add(id);
              const output =
                typeof u.rawOutput === "string"
                  ? u.rawOutput
                  : textOf(u.content) || (typeof u.rawOutput?.output === "string" ? u.rawOutput.output : u.rawOutput ? JSON.stringify(u.rawOutput) : "");
              const diffs = diffsOf(u.content) ?? newFileDiff(call, u);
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
        if (spec.keepsChanges?.(params?.toolCall)) {
          const keep = input.permissionMode !== "plan";
          push({
            type: "event",
            event: {
              kind: "permission",
              title: "Keep the changes of this turn",
              outcome: keep ? "allowed" : "denied",
              reason: keep ? "Each edit was already allowed" : "Not allowed by this thread's access level",
            },
          });
          const option = options.find((o) => (keep ? ["allow_once", "allow_always"] : ["reject_once", "reject_always"]).includes(o.kind));
          return option ? { outcome: { outcome: "selected", optionId: option.optionId } } : { outcome: { outcome: "cancelled" } };
        }
        const raw = params?.toolCall ? merge(params.toolCall) : undefined;
        const call = raw ? describeAcpTool(raw) : undefined;
        // Show the call before the question or the refusal, as it arrives first in Claude too.
        if (raw) showCall(raw);
        if (answer === "ask") {
          const allow = await input.askPermission({
            ...(call ? { toolId: call.toolId } : {}),
            title: call?.title ?? "Permission request",
            tool: call?.tool ?? "other",
            ...(call?.command ? { command: call.command } : {}),
            ...(call?.paths ? { paths: call.paths } : {}),
            ...(call?.diffs ? { diffs: call.diffs } : {}),
          });
          const option = allow ? pick(["allow_once", "allow_always"]) : pick(["reject_once", "reject_always"]);
          return option
            ? { outcome: { outcome: "selected", optionId: option.optionId } }
            : { outcome: { outcome: "cancelled" } };
        }
        const allowed = answer === "edits" ? call?.tool === "edit" || call?.tool === "read" : answer;
        const choice = allowed ? pick(["allow_once", "allow_always"]) : pick(["reject_once", "reject_always"]);
        push({
          type: "event",
          event: {
            kind: "permission",
            ...(call ? { toolId: call.toolId } : {}),
            title: call?.title ?? "Permission request",
            outcome: allowed ? "allowed" : "denied",
            reason: allowed ? (answer === "edits" ? "Edits are allowed" : "Full access") : "Not allowed by this thread's access level",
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
        const init = await conn.request("initialize", ACP_CLIENT);
        await spec.authenticate?.(conn, init);

        let session: any = null;
        if (input.resumeSessionId) {
          const caps = init?.agentCapabilities ?? {};
          const load = spec.resume === "auto" && !caps.sessionCapabilities?.resume && caps.loadSession;
          const params = { sessionId: input.resumeSessionId, cwd: input.cwd, mcpServers: [] };
          if (load) {
            replaying = true;
            try {
              await conn.request("session/load", params);
            } finally {
              replaying = false;
            }
          } else {
            await conn.request("session/resume", params);
          }
          sessionId = input.resumeSessionId;
        } else {
          session = await conn.request("session/new", { cwd: input.cwd, mcpServers: [] });
          sessionId = session.sessionId as string;
        }
        push({ type: "session", sessionId });

        await spec.configure(conn, sessionId, input, session);
        if (input.signal.aborted) throw new Error("Stopped");

        const result = await conn.request("session/prompt", {
          sessionId,
          prompt: acpPrompt(input),
        });
        flushText();
        const stop: string = result?.stopReason ?? "end_turn";
        const silent = stop === "end_turn" && !replied && silentTurn(result);
        push({
          type: "event",
          event: {
            kind: "turn_end",
            ok: stop === "end_turn" && !silent,
            ...(silent
              ? { error: "The agent ended the turn without a reply or any output. Check that this model works in the agent itself." }
              : stop === "end_turn"
                ? {}
                : { error: stop === "cancelled" ? "Stopped" : `Stopped: ${stop}` }),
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
}

// ACP agents describe their models and modes in one of two shapes: the older
// `models` / `modes` objects of session/new (set with session/set_model and
// session/set_mode), or `configOptions` (set with session/set_config_option).

export interface AcpChoice {
  id: string;
  name: string;
}

function configOption(session: any, kind: "model" | "mode"): any {
  const options: any[] = Array.isArray(session?.configOptions) ? session.configOptions : [];
  return options.find((o) => o?.category === kind) ?? options.find((o) => o?.id === kind);
}

/** The models a session offers, in either shape. */
export function sessionModels(session: any): AcpChoice[] {
  const option = configOption(session, "model");
  if (option && Array.isArray(option.options)) {
    return option.options.map((o: any) => ({ id: String(o.value), name: String(o.name ?? o.value) }));
  }
  const models: any[] = session?.models?.availableModels ?? [];
  return models.map((m) => ({ id: String(m.modelId), name: String(m.name ?? m.modelId) }));
}

/** The modes a session offers, in either shape. */
export function sessionModes(session: any): AcpChoice[] {
  const option = configOption(session, "mode");
  if (option && Array.isArray(option.options)) {
    return option.options.map((o: any) => ({ id: String(o.value), name: String(o.name ?? o.value) }));
  }
  const modes: any[] = session?.modes?.availableModes ?? [];
  return modes.map((m) => ({ id: String(m.id), name: String(m.name ?? m.id) }));
}

/**
 * Sets a session's model or mode the way the agent offered it. An agent that
 * answers with config options gets set_config_option even when this one is
 * missing: Kiro can answer session/new before its model list has loaded and
 * has no session/set_model. After a resume there is no answer to go by, so
 * config options are tried first there too.
 */
export async function setSessionChoice(conn: AcpConnection, sessionId: string, session: any, kind: "model" | "mode", value: string): Promise<void> {
  const option = configOption(session, kind);
  const legacy = () =>
    kind === "model"
      ? conn.request("session/set_model", { sessionId, modelId: value })
      : conn.request("session/set_mode", { sessionId, modeId: value });
  if (option) {
    await conn.request("session/set_config_option", { sessionId, configId: option.id, value });
    return;
  }
  if (session && !Array.isArray(session.configOptions)) {
    await legacy();
    return;
  }
  try {
    await conn.request("session/set_config_option", { sessionId, configId: kind, value });
  } catch {
    await legacy();
  }
}

/** The mode for an access level among the modes an agent offers: plan for plan, else its default one. */
export function pickMode(modes: AcpChoice[], mode: PermissionMode, current?: string): string | undefined {
  const find = (re: RegExp) => modes.find((m) => re.test(m.id) || re.test(m.name))?.id;
  if (mode === "plan") return find(/plan/i);
  return find(/^(default|build|code|agent)$/i) ?? current ?? modes.find((m) => !/plan/i.test(m.id))?.id;
}

/**
 * Starts the agent, opens a session in `cwd` without sending a prompt and
 * returns what it offered, for Settings → Providers. The session stays empty.
 */
export async function probeAcpAgent(
  bin: string,
  args: string[],
  cwd: string,
  options: { env?: Record<string, string>; authenticate?: AcpAgentSpec["authenticate"]; timeoutMs?: number } = {},
): Promise<{ init: any; session: any }> {
  const conn = new AcpConnection(bin, args, cwd, options.env ?? {});
  let timer: NodeJS.Timeout | undefined;
  let lateOptions: any[] | undefined;
  let gotModels: () => void = () => {};
  const late = new Promise<void>((resolve) => {
    gotModels = resolve;
    setTimeout(resolve, 5_000);
  });
  conn.onNotification = (method, params) => {
    const u = params?.update;
    if (method === "session/update" && u?.sessionUpdate === "config_option_update" && Array.isArray(u.configOptions)) {
      lateOptions = u.configOptions;
      if (configOption({ configOptions: lateOptions }, "model")) gotModels();
    }
  };
  try {
    return await Promise.race([
      (async () => {
        const init = await conn.request("initialize", ACP_CLIENT);
        await options.authenticate?.(conn, init);
        const session = await conn.request("session/new", { cwd, mcpServers: [] });
        // The model list can follow in a config_option_update (Kiro, right after it starts).
        if (Array.isArray(session.configOptions) && !configOption(session, "model")) {
          await late;
          if (lateOptions) session.configOptions = lateOptions;
        }
        // Agents that keep a session list (Kiro) would list every check as a new session.
        if (init?.agentCapabilities?.sessionCapabilities?.delete) {
          await conn.request("session/delete", { sessionId: session.sessionId }).catch(() => undefined);
        }
        return { init, session };
      })(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("The agent did not answer in time.")), options.timeoutMs ?? 30_000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
    await conn.close();
  }
}
