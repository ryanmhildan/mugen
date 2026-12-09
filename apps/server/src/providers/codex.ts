import { effortFor, type FileDiff, type PermissionMode, type ThreadEvent, type ToolKind } from "@mugen/contracts";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { AcpConnection } from "./acp.ts";
import { installCandidates, parseVersion, run } from "./cli.ts";
import { getProviderSettings } from "./settings.ts";
import type { AdapterEvent, ProviderAdapter, TurnInput } from "./types.ts";

// Codex runs through its official app-server (`codex app-server`, JSON-RPC
// lines on stdio), which uses the ChatGPT sign-in the user made with
// `codex login`. Mugen never sees that token.

/** Folder where the Codex desktop app keeps its own copy of the CLI, one subfolder per build. */
const DESKTOP_BIN = process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, "OpenAI", "Codex", "bin") : null;

export const isDesktopCopy = (bin: string) => !!DESKTOP_BIN && bin.toLowerCase().startsWith(DESKTOP_BIN.toLowerCase());

/** The newest codex.exe the Codex desktop app installed, if any. */
function desktopCodex(): string | null {
  if (!DESKTOP_BIN || !existsSync(DESKTOP_BIN)) return null;
  const found = readdirSync(DESKTOP_BIN)
    .map((d) => join(DESKTOP_BIN, d, "codex.exe"))
    .filter((p) => existsSync(p))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  return found[0] ?? null;
}

/**
 * Finds `codex`: the path set in Settings, then MUGEN_CODEX_PATH, then the npm
 * package's own binary, the usual install folders and PATH, then the copy the
 * Codex desktop app keeps. Returns the first one that runs, with its version.
 */
export async function locateCodex(): Promise<{ bin: string; version: string | null } | null> {
  const configured = getProviderSettings("codex").binaryPath || process.env.MUGEN_CODEX_PATH;
  const npmVendor = process.env.APPDATA
    ? [join(process.env.APPDATA, "npm", "node_modules", "@openai", "codex", "vendor", "x86_64-pc-windows-msvc", "codex")]
    : [];
  const desktop = desktopCodex();
  const list = configured ? [configured] : [...installCandidates("codex", npmVendor), ...(desktop ? [desktop] : [])];
  for (const bin of list) {
    const result = await run(bin, ["--version"], 15_000);
    if (result.notFound) continue;
    return { bin, version: parseVersion(result.stdout + result.stderr) };
  }
  return null;
}

async function requireCodex(): Promise<string> {
  const found = await locateCodex();
  if (!found) throw new Error("Codex CLI was not found. Install Codex, or set its path in Settings → Providers.");
  return found.bin;
}

/** Opens an app-server connection and does the handshake. */
export async function openCodex(bin: string, cwd: string): Promise<AcpConnection> {
  const conn = new AcpConnection(bin, ["app-server"], cwd);
  try {
    await conn.request("initialize", { clientInfo: { name: "mugen", title: "Mugen", version: "0.1.0" }, capabilities: null });
  } catch (err) {
    await conn.close();
    throw err;
  }
  conn.notify("initialized", {});
  return conn;
}

/**
 * Mugen access level → Codex sandbox and approval policy, and the answer to
 * its approval requests.
 */
const MODES: Record<PermissionMode, { sandbox: string; approvalPolicy: string; allow: boolean | "ask" }> = {
  plan: { sandbox: "read-only", approvalPolicy: "never", allow: false },
  // "untrusted" asks before any command that is not known to be safe.
  default: { sandbox: "workspace-write", approvalPolicy: "untrusted", allow: "ask" },
  // Works freely inside the folder's sandbox; anything that needs more is refused,
  // the same contract as Claude's acceptEdits.
  acceptEdits: { sandbox: "workspace-write", approvalPolicy: "on-request", allow: false },
  bypassPermissions: { sandbox: "danger-full-access", approvalPolicy: "never", allow: true },
};

/**
 * Codex reports an edit as a unified diff (the whole content for a new file).
 * Keep the lines each side had: enough for DiffView to show what changed.
 */
function diffOf(change: { path: string; kind?: { type?: string }; diff?: string }): FileDiff {
  const text = (change.diff ?? "").replace(/\r\n/g, "\n").replace(/\r$/, "");
  const type = change.kind?.type;
  if (type === "add") return { path: change.path, oldText: null, newText: text };
  if (type === "delete") return { path: change.path, oldText: text, newText: "" };
  const before: string[] = [];
  const after: string[] = [];
  for (const line of text.split("\n")) {
    if (line.startsWith("---") || line.startsWith("+++")) continue;
    if (line.startsWith("@@")) {
      if (before.length || after.length) {
        before.push("⋯");
        after.push("⋯");
      }
      continue;
    }
    if (line.startsWith("+")) after.push(line.slice(1));
    else if (line.startsWith("-")) before.push(line.slice(1));
    else if (line.startsWith(" ")) {
      before.push(line.slice(1));
      after.push(line.slice(1));
    }
  }
  return { path: change.path, oldText: before.join("\n"), newText: after.join("\n") };
}

/** The command as the agent wrote it, without the shell Codex wraps it in. */
function shownCommand(item: any): string {
  const actions: any[] = Array.isArray(item?.commandActions) ? item.commandActions : [];
  const inner = actions.map((a) => a?.command).filter((c): c is string => typeof c === "string");
  return inner.length ? [...new Set(inner)].join("; ") : String(item?.command ?? "");
}

function commandKind(item: any): ToolKind {
  const types = (Array.isArray(item?.commandActions) ? item.commandActions : []).map((a: any) => a?.type);
  if (types.length && types.every((t: string) => t === "read")) return "read";
  if (types.length && types.every((t: string) => t === "read" || t === "listFiles" || t === "search")) return "search";
  return "execute";
}

type ToolCall = Extract<ThreadEvent, { kind: "tool_call" }>;

/** The shared fields of a Codex item, or null for items that are not tool calls. */
export function describeCodexItem(item: any): ToolCall | null {
  const base = { kind: "tool_call" as const, toolId: String(item?.id), name: String(item?.type), input: item };
  switch (item?.type) {
    case "commandExecution": {
      const command = shownCommand(item);
      const tool = commandKind(item);
      const readPath = tool === "read" ? item.commandActions?.[0]?.path : undefined;
      return {
        ...base,
        title: readPath ? `Read ${readPath}` : command,
        tool,
        command,
        ...(readPath ? { paths: [String(readPath)] } : {}),
      };
    }
    case "fileChange": {
      const changes: any[] = Array.isArray(item.changes) ? item.changes : [];
      const paths = changes.map((c) => String(c.path));
      const verb = changes.length === 1 && changes[0].kind?.type === "add" ? "Create" : changes[0]?.kind?.type === "delete" ? "Delete" : "Edit";
      return {
        ...base,
        title: paths.length === 1 ? `${verb} ${paths[0]}` : `Edit ${paths.length} files`,
        tool: "edit",
        ...(paths.length ? { paths } : {}),
        ...(changes.length ? { diffs: changes.map(diffOf) } : {}),
      };
    }
    case "mcpToolCall":
      return { ...base, name: `${item.server}.${item.tool}`, title: `${item.server}: ${item.tool}`, tool: "other" };
    case "dynamicToolCall":
      return { ...base, name: String(item.tool), title: String(item.tool), tool: "other" };
    case "webSearch": {
      const query = item.action?.query ?? item.query;
      const url = item.action?.url;
      return { ...base, title: query ? `Search the web: ${query}` : url ? `Open ${url}` : "Search the web", tool: "fetch" };
    }
    case "collabAgentToolCall":
      return { ...base, title: item.prompt ? `Agent: ${String(item.prompt).slice(0, 80)}` : "Agent", tool: "agent" };
    case "imageView":
      return { ...base, title: `View ${item.path}`, tool: "read", paths: [String(item.path)] };
    default:
      return null;
  }
}

function resultOf(item: any): Extract<ThreadEvent, { kind: "tool_result" }> {
  const failed = item.status === "failed" || item.status === "declined";
  let output = "";
  if (item.type === "commandExecution") output = item.aggregatedOutput ?? "";
  else if (item.type === "mcpToolCall") {
    output = item.error?.message ?? (item.result?.content ?? []).map((c: any) => (c?.type === "text" ? c.text : JSON.stringify(c))).join("\n");
  } else if (item.type === "dynamicToolCall") {
    output = (item.contentItems ?? []).map((c: any) => c?.text ?? JSON.stringify(c)).join("\n");
  }
  if (item.status === "declined" && !output.trim()) output = "Declined.";
  const exitFailed = item.type === "commandExecution" && typeof item.exitCode === "number" && item.exitCode !== 0;
  const diffs = item.type === "fileChange" && Array.isArray(item.changes) && item.changes.length ? item.changes.map(diffOf) : undefined;
  return {
    kind: "tool_result",
    toolId: String(item.id),
    output,
    isError: failed || exitFailed || item.success === false,
    ...(diffs ? { diffs } : {}),
  };
}

/** The app-server input of a message: its images as files, then its text. */
export function codexInput(input: Pick<TurnInput, "text" | "images">): Record<string, unknown>[] {
  return [
    ...(input.images ?? []).map((i) => ({ type: "localImage", path: i.path })),
    ...(input.text ? [{ type: "text", text: input.text, text_elements: [] }] : []),
  ];
}

export const codexAdapter: ProviderAdapter = {
  id: "codex",

  async *runTurn(input: TurnInput): AsyncIterable<AdapterEvent> {
    const codex = await requireCodex();
    const policy = MODES[input.permissionMode];
    const conn = await openCodex(codex, input.cwd);

    // Notifications arrive as callbacks; queue them so this generator yields them in order.
    const queue: AdapterEvent[] = [];
    let wake: (() => void) | undefined;
    const push = (ev: AdapterEvent) => {
      queue.push(ev);
      wake?.();
    };

    const items = new Map<string, any>();
    const shown = new Set<string>();
    const show = (item: any) => {
      const call = describeCodexItem(item);
      if (!call || shown.has(call.toolId)) return call;
      shown.add(call.toolId);
      push({ type: "event", event: call });
      return call;
    };

    let threadId: string | undefined;
    let turnId: string | undefined;
    let error: string | undefined;
    let finish: (turn: any) => void = () => {};
    const completed = new Promise<any>((resolve) => (finish = resolve));

    conn.onNotification = (method, params) => {
      if (threadId && params?.threadId && params.threadId !== threadId) return; // a sub-agent's thread
      switch (method) {
        case "item/agentMessage/delta":
          push({ type: "delta", text: String(params.delta ?? "") });
          return;
        case "item/started":
          items.set(params.item.id, params.item);
          show(params.item);
          return;
        case "item/completed": {
          const item = params.item;
          items.set(item.id, item);
          if (item.type === "agentMessage") {
            if (String(item.text).trim()) push({ type: "event", event: { kind: "assistant", text: item.text, model: input.model } });
            return;
          }
          if (item.type === "contextCompaction") {
            // Codex compacts on its own when the context fills up.
            push({ type: "event", event: { kind: "compacted", trigger: "auto" } });
            return;
          }
          if (show(item)) push({ type: "event", event: resultOf(item) });
          return;
        }
        case "error":
          if (!params?.willRetry) error = params?.error?.message ?? "Codex reported an error.";
          return;
        case "turn/completed":
          finish(params.turn);
          return;
      }
    };

    conn.onRequest = async (method, params) => {
      const isCommand = method === "item/commandExecution/requestApproval";
      if (!isCommand && method !== "item/fileChange/requestApproval") {
        throw new Error(`Not supported: ${method}`);
      }
      const item = items.get(params.itemId) ?? (isCommand ? { type: "commandExecution", id: params.itemId, command: params.command, commandActions: params.commandActions } : null);
      const call = item ? show(item) : null;
      const title = call?.title ?? (isCommand ? `Run ${params.command ?? "a command"}` : "Edit files");
      if (policy.allow === "ask") {
        const allow = await input.askPermission({
          ...(call ? { toolId: call.toolId } : {}),
          title,
          ...(params.reason ? { detail: String(params.reason) } : {}),
          tool: call?.tool ?? (isCommand ? "execute" : "edit"),
          ...(call?.command ? { command: call.command } : {}),
          ...(call?.paths ? { paths: call.paths } : {}),
          ...(call?.diffs ? { diffs: call.diffs } : {}),
        });
        return { decision: allow ? "accept" : "decline" };
      }
      push({
        type: "event",
        event: {
          kind: "permission",
          ...(call ? { toolId: call.toolId } : {}),
          title,
          outcome: policy.allow ? "allowed" : "denied",
          reason: policy.allow ? "Full access" : "Not allowed by this thread's access level",
        },
      });
      return { decision: policy.allow ? "accept" : "decline" };
    };

    const started = Date.now();
    const onAbort = () => {
      if (threadId && turnId) void conn.request("turn/interrupt", { threadId, turnId }).catch(() => {});
    };
    input.signal.addEventListener("abort", onAbort, { once: true });

    const turn = (async () => {
      const settings = {
        cwd: input.cwd,
        model: input.model,
        approvalPolicy: policy.approvalPolicy,
        sandbox: policy.sandbox,
      };
      const opened = input.resumeSessionId
        ? await conn.request("thread/resume", { threadId: input.resumeSessionId, ...settings, excludeTurns: true })
        : await conn.request("thread/start", settings);
      threadId = String(opened.thread.id);
      push({ type: "session", sessionId: threadId });
      if (input.signal.aborted) throw new Error("Stopped");

      const startedTurn = await conn.request("turn/start", {
        threadId,
        effort: effortFor(input.model, input.effort),
        input: codexInput(input),
      });
      turnId = String(startedTurn.turn.id);
      if (input.signal.aborted) onAbort();

      const done = await Promise.race([
        completed,
        conn.exited.then(() => {
          throw new Error(error ?? "Codex stopped before the turn finished.");
        }),
      ]);
      const status: string = done?.status ?? "failed";
      const message = done?.error?.message ?? error;
      push({
        type: "event",
        event: {
          kind: "turn_end",
          ok: status === "completed",
          ...(status === "completed" ? {} : { error: status === "interrupted" ? "Stopped" : (message ?? `Stopped: ${status}`) }),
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
