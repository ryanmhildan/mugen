import { useCallback, useEffect, useReducer, useRef } from "react";
import { setProviderModels } from "@mugen/contracts";
import type {
  AgentCommand,
  ClaudeSessionInfo,
  ClientMessage,
  FileDiff,
  GitStatus,
  MugenWorktree,
  ProviderInfo,
  ServerInfo,
  ServerMessage,
  StoredEvent,
  Thread,
} from "@mugen/contracts";

interface State {
  connected: boolean;
  threads: Thread[];
  events: Record<string, StoredEvent[]>;
  /** Assistant text still streaming in, per thread. */
  live: Record<string, string>;
  error: string | null;
  /** Information to show briefly, such as what to do after a sign-in window opens. */
  notice: string | null;
  created: Thread | null;
  providers: ProviderInfo[];
  /** Claude Code sessions that can be imported; null until asked for. */
  importable: ClaudeSessionInfo[] | null;
  /** Git status per thread, when asked for. */
  git: Record<string, GitStatus>;
  /** File diffs by gitKey(threadId, path). */
  gitFiles: Record<string, { diff: FileDiff | null; note?: string }>;
  /** About the server, for Settings → About; null until asked for. */
  serverInfo: ServerInfo | null;
  /** Whether a folder is in a git repository, by the path the UI asked about. */
  folders: Record<string, { repo: boolean; branch: string | null }>;
  /** Branches Mugen made for threads, for Settings → Worktrees; null until asked for. */
  worktrees: MugenWorktree[] | null;
  /** The answer to the latest @-mention search. */
  fileSearch: { cwd: string; query: string; files: string[] } | null;
  /** Claude Code's commands for the / menu, for the folder last asked about. */
  agentCommands: { cwd: string; commands: AgentCommand[] } | null;
}

type Action =
  | { type: "connected"; value: boolean }
  | { type: "server"; msg: ServerMessage }
  | { type: "clearError" }
  | { type: "clearNotice" }
  | { type: "clearCreated" };

const initial: State = {
  connected: false,
  threads: [],
  events: {},
  live: {},
  error: null,
  notice: null,
  created: null,
  providers: [],
  importable: null,
  git: {},
  gitFiles: {},
  serverInfo: null,
  folders: {},
  worktrees: null,
  fileSearch: null,
  agentCommands: null,
};

export const gitKey = (threadId: string, path: string) => `${threadId}::${path}`;

const sortThreads = (threads: Thread[]) =>
  [...threads].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

function reducer(state: State, action: Action): State {
  if (action.type === "connected") return { ...state, connected: action.value };
  if (action.type === "clearError") return { ...state, error: null };
  if (action.type === "clearNotice") return { ...state, notice: null };
  if (action.type === "clearCreated") return { ...state, created: null };

  const msg = action.msg;
  switch (msg.t) {
    case "threads":
      return { ...state, threads: sortThreads(msg.threads) };
    case "thread":
    case "thread.created": {
      const rest = state.threads.filter((t) => t.id !== msg.thread.id);
      return {
        ...state,
        threads: sortThreads([...rest, msg.thread]),
        created: msg.t === "thread.created" ? msg.thread : state.created,
        live: msg.thread.running ? state.live : { ...state.live, [msg.thread.id]: "" },
      };
    }
    case "thread.deleted":
      return { ...state, threads: state.threads.filter((t) => t.id !== msg.threadId) };
    case "history":
      return { ...state, events: { ...state.events, [msg.threadId]: msg.events } };
    case "event": {
      const list = state.events[msg.threadId];
      // Events for a thread we never opened are fetched with its history later.
      if (!list) return state;
      if (list.some((e) => e.seq === msg.event.seq)) return state;
      const clearsLive = msg.event.event.kind !== "user";
      return {
        ...state,
        events: { ...state.events, [msg.threadId]: [...list, msg.event] },
        live: clearsLive ? { ...state.live, [msg.threadId]: "" } : state.live,
      };
    }
    case "delta":
      return {
        ...state,
        live: { ...state.live, [msg.threadId]: (state.live[msg.threadId] ?? "") + msg.text },
      };
    case "providers":
      // Providers like OpenCode report the models the user's setup offers.
      for (const p of msg.providers) if (p.status?.models) setProviderModels(p.id, p.status.models);
      return { ...state, providers: msg.providers };
    case "git.status": {
      // A new status makes the file diffs of that thread stale.
      const prefix = gitKey(msg.status.threadId, "");
      const gitFiles = Object.fromEntries(Object.entries(state.gitFiles).filter(([k]) => !k.startsWith(prefix)));
      return { ...state, git: { ...state.git, [msg.status.threadId]: msg.status }, gitFiles };
    }
    case "git.file":
      return {
        ...state,
        gitFiles: { ...state.gitFiles, [gitKey(msg.threadId, msg.path)]: { diff: msg.diff, note: msg.note } },
      };
    case "server.info":
      return { ...state, serverInfo: msg.info };
    case "files":
      return { ...state, fileSearch: { cwd: msg.cwd, query: msg.query, files: msg.files } };
    case "commands":
      return { ...state, agentCommands: { cwd: msg.cwd, commands: msg.commands } };
    case "folder.info":
      return { ...state, folders: { ...state.folders, [msg.cwd]: { repo: msg.repo, branch: msg.branch } } };
    case "worktrees":
      return { ...state, worktrees: msg.worktrees };
    case "import.sessions":
      return { ...state, importable: msg.sessions };
    case "notice":
      return { ...state, notice: msg.message };
    case "error":
      return { ...state, error: msg.message };
  }
  return state;
}

/** Messages only the side panel reads. */
export type PanelMessage = Extract<
  ServerMessage,
  { t: "files.list" | "files.found" | "files.changed" | "file.content" | "file.saved" | "terminal.output" | "terminal.exit" }
>;
export type Listen = (listener: (msg: PanelMessage) => void) => () => void;

const PANEL_MESSAGES = new Set(["files.list", "files.found", "files.changed", "file.content", "file.saved", "terminal.output", "terminal.exit"]);
const isPanelMessage = (msg: ServerMessage): msg is PanelMessage => PANEL_MESSAGES.has(msg.t);

export function useMugen() {
  const [state, dispatch] = useReducer(reducer, initial);
  const socket = useRef<WebSocket | null>(null);
  const opened = useRef(new Set<string>());
  // Folder dialogs the server is showing, by request id.
  const dialogs = useRef(new Map<string, (answer: { path: string | null; error?: string }) => void>());
  // The side panel's own messages: terminal output is too frequent for app state.
  const listeners = useRef(new Set<(msg: PanelMessage) => void>());

  useEffect(() => {
    let stopped = false;
    let retry = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const connect = () => {
      const scheme = location.protocol === "https:" ? "wss" : "ws";
      const ws = new WebSocket(`${scheme}://${location.host}/ws`);
      socket.current = ws;
      ws.onopen = () => {
        retry = 0;
        dispatch({ type: "connected", value: true });
        ws.send(JSON.stringify({ t: "threads.list" } satisfies ClientMessage));
        ws.send(JSON.stringify({ t: "providers.list" } satisfies ClientMessage));
        for (const id of opened.current) {
          ws.send(JSON.stringify({ t: "thread.open", threadId: id } satisfies ClientMessage));
        }
      };
      ws.onmessage = (e) => {
        const msg = JSON.parse(e.data) as ServerMessage;
        if (msg.t === "folder.chosen") {
          dialogs.current.get(msg.requestId)?.({ path: msg.path, ...(msg.error ? { error: msg.error } : {}) });
          dialogs.current.delete(msg.requestId);
          return;
        }
        if (isPanelMessage(msg)) {
          for (const listener of listeners.current) listener(msg);
          return;
        }
        dispatch({ type: "server", msg });
      };
      ws.onclose = () => {
        dispatch({ type: "connected", value: false });
        if (!stopped) timer = setTimeout(connect, Math.min(5000, 500 * 2 ** retry++));
      };
    };
    connect();
    return () => {
      stopped = true;
      clearTimeout(timer);
      socket.current?.close();
    };
  }, []);

  const send = useCallback((msg: ClientMessage) => {
    const ws = socket.current;
    if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  }, []);

  const openThread = useCallback(
    (threadId: string) => {
      opened.current.add(threadId);
      send({ t: "thread.open", threadId });
    },
    [send],
  );

  /**
   * The system's folder dialog: Electron's in the desktop app, else one the
   * local server opens. Resolves with null when the user cancels.
   */
  const chooseFolder = useCallback(async (defaultPath?: string): Promise<{ path: string | null; error?: string }> => {
    const desktop = window.mugenDesktop;
    if (desktop?.chooseFolder) {
      try {
        return { path: await desktop.chooseFolder(defaultPath) };
      } catch (err) {
        return { path: null, error: err instanceof Error ? err.message : String(err) };
      }
    }
    const ws = socket.current;
    if (ws?.readyState !== WebSocket.OPEN) return { path: null, error: "Not connected to the Mugen server." };
    const requestId = crypto.randomUUID();
    return new Promise((resolve) => {
      dialogs.current.set(requestId, resolve);
      ws.send(JSON.stringify({ t: "folder.choose", requestId, ...(defaultPath ? { defaultPath } : {}) } satisfies ClientMessage));
      // A dropped connection never answers.
      ws.addEventListener("close", () => {
        if (dialogs.current.delete(requestId)) resolve({ path: null, error: "The connection to the server was lost." });
      }, { once: true });
    });
  }, []);

  /** Subscribes to the Files and Terminal panels' messages; returns the unsubscribe. */
  const listen = useCallback((listener: (msg: PanelMessage) => void) => {
    listeners.current.add(listener);
    return () => void listeners.current.delete(listener);
  }, []);

  return {
    state,
    send,
    listen,
    chooseFolder,
    openThread,
    clearError: () => dispatch({ type: "clearError" }),
    clearNotice: () => dispatch({ type: "clearNotice" }),
    clearCreated: () => dispatch({ type: "clearCreated" }),
  };
}
