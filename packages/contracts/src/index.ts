// The wire boundary between the Mugen server and its clients.
// Clients only ever see these shapes, never a provider's native messages.

/** Shown in Settings → About. Keep in step with package.json. */
export const MUGEN_VERSION = "0.6.3";

export type ProviderId = "claude" | "antigravity" | "codex" | "opencode" | "kiro" | "grok" | "muse";

export const PROVIDERS: { id: ProviderId; label: string }[] = [
  { id: "claude", label: "Claude" },
  { id: "antigravity", label: "Antigravity" },
  { id: "codex", label: "Codex" },
  { id: "opencode", label: "OpenCode" },
  { id: "kiro", label: "Kiro" },
  { id: "grok", label: "Grok Build" },
  { id: "muse", label: "Muse Code" },
];

/** How hard the model thinks before answering. */
export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

export const EFFORTS: { id: Effort; label: string }[] = [
  { id: "low", label: "Low" },
  { id: "medium", label: "Medium" },
  { id: "high", label: "High" },
  { id: "xhigh", label: "Extra High" },
  { id: "max", label: "Max" },
];

export const DEFAULT_EFFORT: Effort = "medium";

export interface ModelOption {
  id: string;
  label: string;
  provider: ProviderId;
  /** Effort levels the model accepts, lowest first. Empty when it has no setting for it. */
  efforts: Effort[];
}

const ALL_EFFORTS: Effort[] = ["low", "medium", "high", "xhigh", "max"];

export const MODELS: ModelOption[] = [
  { id: "claude-opus-5-5", label: "Claude Opus 5.5", provider: "claude", efforts: ALL_EFFORTS },
  { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", provider: "claude", efforts: ALL_EFFORTS },
  { id: "claude-fable-5-2", label: "Claude Fable 5.2", provider: "claude", efforts: ALL_EFFORTS },
  { id: "claude-haiku-5-5", label: "Claude Haiku 5.5", provider: "claude", efforts: ALL_EFFORTS },
  { id: "gemini-4-neon", label: "Gemini 4 Neon", provider: "antigravity", efforts: ["low", "medium", "high", "xhigh"] },
  { id: "gemini-4-carbon", label: "Gemini 4 Carbon", provider: "antigravity", efforts: ["low", "medium", "high"] },
  { id: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen", provider: "antigravity", efforts: ["low", "medium", "high", "xhigh"] },
  { id: "gpt-6-luna", label: "GPT-6 Luna", provider: "codex", efforts: ALL_EFFORTS },
  { id: "gpt-5.6-luna", label: "GPT-5.6 Luna", provider: "codex", efforts: ALL_EFFORTS },
];

export const DEFAULT_MODEL = "claude-opus-5-5";

/**
 * Providers whose models come from the user's own setup (OpenCode lists the
 * providers the user configured). Their ids are `<provider>:<the agent's id>`.
 */
export const DYNAMIC_PROVIDERS: ProviderId[] = ["opencode", "kiro", "grok", "muse"];

const dynamicModels = new Map<ProviderId, ModelOption[]>();

/** Sets the models a provider reported, replacing what it reported before. */
export function setProviderModels(provider: ProviderId, models: ModelOption[]): void {
  dynamicModels.set(provider, models);
}

/** Every model: the fixed ones, then those the providers reported. */
export function allModels(): ModelOption[] {
  return [...MODELS, ...[...dynamicModels.values()].flat()];
}

/** The agent's own id of a dynamic model, e.g. `opencode/big-pickle` for `opencode:opencode/big-pickle`. */
export const agentModelId = (id: string) => id.slice(id.indexOf(":") + 1);

/** A readable name for a model id an agent reported: `opencode/big-pickle` → "Big Pickle". */
export function modelLabel(agentId: string): string {
  const [vendor, ...rest] = agentId.split("/");
  const name = rest.join("/") || vendor;
  const words = name.replace(/[-_]+/g, " ").replace(/\b([a-z])/g, (c) => c.toUpperCase());
  return vendor === "opencode" || rest.length === 0 ? words : `${words} (${vendor})`;
}

export function findModel(id: string): ModelOption | undefined {
  const known = allModels().find((m) => m.id === id);
  if (known) return known;
  // A model from a provider's list that hasn't arrived yet, or no longer offered.
  const provider = DYNAMIC_PROVIDERS.find((p) => id.startsWith(`${p}:`));
  return provider ? { id, label: modelLabel(agentModelId(id)), provider, efforts: [] } : undefined;
}

/** The closest effort the model accepts, never above the one asked for if a lower one exists. */
export function effortFor(modelId: string, effort: Effort): Effort {
  return closestEffort(findModel(modelId)?.efforts ?? ALL_EFFORTS, effort);
}

/** The closest of `efforts` to the one asked for: itself, else the nearest lower one, else the lowest. Empty means any. */
export function closestEffort(efforts: readonly Effort[], effort: Effort): Effort {
  if (efforts.length === 0 || efforts.includes(effort)) return effort;
  const wanted = ALL_EFFORTS.indexOf(effort);
  const lower = efforts.filter((e) => ALL_EFFORTS.indexOf(e) < wanted);
  return lower.at(-1) ?? efforts[0]!;
}

export const isEffort = (value: unknown): value is Effort => typeof value === "string" && (ALL_EFFORTS as string[]).includes(value);

/** Mugen's effort levels among an agent's own names for them, lowest first. */
export const effortsAmong = (values: readonly unknown[]): Effort[] => ALL_EFFORTS.filter((e) => values.includes(e));

// "ask" (approve each tool in the UI) arrives in a later stage.
export type PermissionMode = "plan" | "default" | "acceptEdits" | "bypassPermissions";

export const PERMISSION_MODES: { id: PermissionMode; label: string }[] = [
  { id: "plan", label: "Plan only" },
  { id: "default", label: "Ask first" },
  { id: "acceptEdits", label: "Accept edits" },
  { id: "bypassPermissions", label: "Full access" },
];

/** What the user sets per provider in Settings → Providers. */
export interface ProviderSettings {
  enabled: boolean;
  /** Shown instead of the provider's name. Empty means the default name. */
  displayName: string;
  /** Path to the provider's CLI. Empty means find it automatically. */
  binaryPath: string;
}

/** What Mugen last found out about a provider's CLI and sign-in. */
export interface ProviderStatus {
  installed: boolean;
  version: string | null;
  /** The executable that was checked. */
  binary: string | null;
  /** False when the CLI is too old for Mugen. */
  compatible: boolean;
  /** Null when it could not be checked, for example because the CLI is missing. */
  signedIn: boolean | null;
  account: string | null;
  plan: string | null;
  /** A problem to show the user, with what to do about it. */
  message: string | null;
  checkedAt: string;
  /** For providers whose models depend on the user's setup: the models it offers now. */
  models?: ModelOption[];
}

export type ProviderAction = "signIn" | "signOut" | "update";

export interface ProviderInfo {
  id: ProviderId;
  label: string;
  settings: ProviderSettings;
  status: ProviderStatus | null;
  /** What Mugen is doing with this provider right now. */
  busy: "checking" | ProviderAction | null;
}

/**
 * Research → Review → Execute: one model researches read-only and writes a
 * plan, the user reviews it, then another model builds it with the whole
 * conversation handed over.
 */
export type FlowStage = "research" | "review" | "execute" | "done";

export interface FlowSetup {
  research: { model: string; effort: Effort };
  execute: { model: string; effort: Effort; permissionMode: PermissionMode };
}

export interface Flow extends FlowSetup {
  stage: FlowStage;
}

export const DEFAULT_FLOW: FlowSetup = {
  research: { model: "gemini-4-neon", effort: "high" },
  execute: { model: "claude-opus-5-5", effort: "high", permissionMode: "acceptEdits" },
};

/** An agent waiting for the user to allow or deny an action ("Ask first"). */
export interface PermissionRequest {
  id: string;
  toolId?: string;
  title: string;
  /** Why it asks, or what allowing it grants. */
  detail?: string;
  tool: ToolKind;
  command?: string;
  paths?: string[];
  diffs?: FileDiff[];
  askedAt: string;
}

/** A git worktree Mugen made for one thread, so threads don't share a working copy. */
export interface ThreadWorktree {
  /** The repository's own folder (its top level). */
  repo: string;
  /** The worktree's folder. The thread's cwd is in it. */
  path: string;
  /** The branch the thread works on, e.g. mugen/1a2b3c4d. */
  branch: string;
  /** The branch the repository was on when the thread started, if any. */
  baseBranch: string | null;
}

export interface Thread {
  id: string;
  title: string;
  provider: ProviderId;
  model: string;
  effort: Effort;
  cwd: string;
  permissionMode: PermissionMode;
  /** The provider's own session id, used to resume the conversation. */
  providerSessionId: string | null;
  /** Set while the thread runs Research → Review → Execute. */
  flow: Flow | null;
  /** The Claude Code session this thread was imported from. */
  importedFrom: string | null;
  /** Set when the thread works in its own git worktree. */
  worktree?: ThreadWorktree | null;
  /** Requests waiting for the user's answer. Empty unless access is "Ask first". */
  waiting: PermissionRequest[];
  running: boolean;
  /** Set when the thread is archived: hidden from the sidebar, listed in Settings → Archive. */
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** What a tool call does, the same for every provider. */
export type ToolKind = "read" | "edit" | "execute" | "search" | "fetch" | "think" | "agent" | "other";

/** A change to one file. `oldText` is null for a new file or a full rewrite. */
export interface FileDiff {
  path: string;
  oldText: string | null;
  newText: string;
}

/** Image types every agent accepts. */
export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"] as const;
export type ImageType = (typeof IMAGE_TYPES)[number];
/** At most this many images in one message, each at most MAX_IMAGE_BYTES. */
export const MAX_IMAGES = 4;
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

/** An image sent with a message, as the client uploads it. `data` is base64. */
export interface ImageUpload {
  name: string;
  mimeType: string;
  data: string;
}

/**
 * An image the server stored with a user message. The file is served at
 * `/attachments/<threadId>/<id>`.
 */
export interface ImageAttachment {
  id: string;
  name: string;
  mimeType: ImageType;
}

export type ThreadEvent =
  | { kind: "user"; text: string; images?: ImageAttachment[] }
  | { kind: "assistant"; text: string; model?: string }
  | {
      kind: "tool_call";
      toolId: string;
      /** The provider's own tool name, e.g. Bash or run_command. */
      name: string;
      input: unknown;
      /** Short human description, e.g. "Read src/index.ts". */
      title?: string;
      /** Missing on events stored before stage 3: treat as "other". */
      tool?: ToolKind;
      /** Files the call works on. */
      paths?: string[];
      /** The shell command, for execute calls. */
      command?: string;
      /** Planned file changes, when the provider says them up front. */
      diffs?: FileDiff[];
    }
  | {
      kind: "tool_result";
      toolId: string;
      output: string;
      isError: boolean;
      /** File changes reported with the result. */
      diffs?: FileDiff[];
    }
  /** The thread moved to a model of another provider, which got the transcript so far. */
  | { kind: "handoff"; fromModel: string; toModel: string; reason: "switch" | "execute" }
  /**
   * The agent summarized the conversation so far to free up context: asked
   * for (`/compact`) or on its own when the context was full.
   */
  | { kind: "compacted"; trigger: "manual" | "auto"; tokensBefore?: number }
  /**
   * A permission the agent asked for and how it was answered: by the user in
   * Ask first, else by the thread's access level.
   */
  | {
      kind: "permission";
      toolId?: string;
      title: string;
      outcome: "allowed" | "denied";
      reason?: string;
    }
  | {
      kind: "turn_end";
      ok: boolean;
      error?: string;
      durationMs?: number;
      costUsd?: number;
    };

export interface StoredEvent {
  seq: number;
  at: string;
  event: ThreadEvent;
}

/** A Claude Code session on disk (~/.claude/projects) that can be imported. */
export interface ClaudeSessionInfo {
  id: string;
  /** The folder the session ran in. */
  cwd: string;
  title: string;
  updatedAt: string;
  sizeBytes: number;
  /** The Mugen thread that already holds this session, if any. */
  threadId: string | null;
}

/** One line found by files.grep. */
export interface GrepMatch {
  /** Relative to the folder searched, with forward slashes. */
  path: string;
  /** 1-based. */
  line: number;
  /** The line without its indentation, cut around the first match when long ("…" marks a cut). */
  text: string;
  /** Where the query appears in `text`, as [start, end) offsets. */
  ranges: [number, number][];
}

/**
 * A change made from the Files panel. Create makes missing folders above the
 * path; rename never overwrites; delete moves to the system's trash unless
 * `permanent`. Nothing inside `.git` or outside the folder is touched.
 */
export type FileChange =
  | { op: "create"; path: string; folder?: boolean }
  | { op: "rename"; from: string; to: string }
  | { op: "delete"; path: string; permanent?: boolean };

/** One changed file in a thread's folder, from `git status`. */
export interface GitFile {
  path: string;
  /** Porcelain XY code, e.g. " M", "A ", "??". */
  code: string;
}

export interface GitStatus {
  threadId: string;
  /** False when the folder is not in a git repository. */
  repo: boolean;
  branch: string | null;
  ahead: number;
  behind: number;
  /** Paths in `files` are relative to the repository's root, which is not always the thread's folder. */
  files: GitFile[];
  /** The thread's folder inside the repository, e.g. "apps/web/" ("" at the root). Missing before 0.6.2. */
  prefix?: string;
  /** For a thread in its own worktree: what merging its branch would bring. */
  worktree?: { base: string | null; unmerged: number } | null;
}

/** A branch Mugen made for a thread, with its worktree if it still has one. */
export interface MugenWorktree {
  repo: string;
  branch: string;
  /** The worktree folder, or null when only the branch is left. */
  path: string | null;
  /** The thread working in it, or null after the thread was deleted. */
  threadId: string | null;
  /** Uncommitted files in the worktree. */
  changes: number;
  /** Commits on the branch that the repository's checked-out branch lacks. */
  unmerged: number;
  /** The branch checked out in the repository itself. */
  repoBranch: string | null;
}

export type ClientMessage =
  | { t: "threads.list" }
  | {
      t: "thread.create";
      cwd: string;
      model: string;
      effort: Effort;
      permissionMode: PermissionMode;
      /** Start in Research → Review → Execute. Model, effort and access then come from it. */
      flow?: FlowSetup;
      /** Work in a new git worktree on its own branch instead of in the folder itself. */
      worktree?: boolean;
    }
  | { t: "thread.open"; threadId: string }
  | {
      t: "thread.update";
      threadId: string;
      model?: string;
      effort?: Effort;
      permissionMode?: PermissionMode;
      title?: string;
    }
  | { t: "thread.delete"; threadId: string }
  | { t: "thread.archive"; threadId: string; archived: boolean }
  | { t: "server.info" }
  /** Whether a folder is in a git repository, for the new-thread screen. */
  | { t: "folder.info"; cwd: string }
  /** Open the system's folder dialog on the server's machine (the web app in a browser). */
  | { t: "folder.choose"; requestId: string; defaultPath?: string }
  /** Files in a folder whose path matches what was typed after @ in the composer. */
  | { t: "files.search"; cwd: string; query: string }
  /** Every file of a folder, for the Files panel. */
  | { t: "files.list"; cwd: string }
  /** One file's text, for the Files panel. `path` is relative to `cwd`. */
  | { t: "file.read"; cwd: string; path: string }
  /**
   * The lines of a folder's files that contain `query` as plain text, for the
   * Files panel; case is ignored unless `matchCase`. A newer search from the
   * same connection ends the one before, which then gets no answer.
   */
  | { t: "files.grep"; requestId: string; cwd: string; query: string; matchCase?: boolean }
  /** Add, rename or delete a file or folder from the Files panel. Paths are relative to `cwd`. */
  | { t: "files.change"; requestId: string; cwd: string; change: FileChange }
  /**
   * Save a file edited in the Files panel: only a UTF-8 text file that already
   * exists inside `cwd` (never in `.git`). With `version` (from file.content or
   * an earlier file.saved), a file that changed on disk since is not written
   * and the answer says `conflict`; without it the file is overwritten.
   */
  | { t: "file.write"; requestId: string; cwd: string; path: string; text: string; version?: string }
  /**
   * The Terminal panel's shell: started in `cwd` if `terminalId` has none,
   * else joined, with its recent output replayed (marked with `attachId`).
   * Shells keep running when the page closes; terminal.close ends one.
   */
  | { t: "terminal.open"; terminalId: string; attachId: string; cwd: string; cols: number; rows: number }
  | { t: "terminal.input"; terminalId: string; data: string }
  | { t: "terminal.resize"; terminalId: string; cols: number; rows: number }
  | { t: "terminal.close"; terminalId: string }
  /** Claude Code's own slash commands (custom commands and skills) for a folder. */
  | { t: "commands.list"; cwd: string }
  | { t: "turn.send"; threadId: string; text: string; images?: ImageUpload[] }
  | { t: "turn.interrupt"; threadId: string }
  /** Approve the plan: switch to the execute model and build it, with an optional note. */
  | { t: "flow.execute"; threadId: string; note?: string }
  /** Leave the flow and keep chatting with the current model. */
  | { t: "flow.leave"; threadId: string }
  | { t: "permission.answer"; threadId: string; requestId: string; allow: boolean }
  | { t: "git.status"; threadId: string }
  /** The change in one file: last commit against the working copy. */
  | { t: "git.file"; threadId: string; path: string }
  /** Stage everything and commit it. */
  | { t: "git.commit"; threadId: string; message: string }
  /** Merge a worktree thread's branch into the branch it was made from. */
  | { t: "worktree.merge"; threadId: string }
  | { t: "worktrees.list" }
  /** Remove a worktree whose thread is gone; with deleteBranch, its branch too. */
  | { t: "worktree.remove"; repo: string; branch: string; deleteBranch: boolean }
  | { t: "import.list" }
  /** Copy a Claude Code session into a new thread that resumes it. */
  | { t: "import.claude"; sessionId: string }
  | { t: "providers.list" }
  | { t: "providers.refresh"; id?: ProviderId }
  | { t: "provider.settings"; id: ProviderId; patch: Partial<ProviderSettings> }
  | { t: "provider.action"; id: ProviderId; action: ProviderAction };

/**
 * A slash command of Claude Code that the / menu offers: a custom command
 * (`.claude/commands`) or a skill (`.claude/skills`), from the project or
 * from the user's own config. It is sent as `/name args` text.
 */
export interface AgentCommand {
  name: string;
  description: string;
  argumentHint?: string;
  scope: "project" | "user";
  kind: "command" | "skill";
}

/** About this Mugen server, for Settings → About. */
export interface ServerInfo {
  version: string;
  dataDir: string;
  address: string;
  platform: string;
  node: string;
}

export type ServerMessage =
  | { t: "threads"; threads: Thread[] }
  | { t: "thread"; thread: Thread }
  /** Sent only to the client that asked, so it can open the new thread. */
  | { t: "thread.created"; thread: Thread }
  | { t: "thread.deleted"; threadId: string }
  | { t: "history"; threadId: string; events: StoredEvent[] }
  | { t: "event"; threadId: string; event: StoredEvent }
  /** Streaming text of the assistant message in progress. Not persisted. */
  | { t: "delta"; threadId: string; text: string }
  | { t: "providers"; providers: ProviderInfo[] }
  | { t: "import.sessions"; sessions: ClaudeSessionInfo[] }
  | { t: "git.status"; status: GitStatus }
  | { t: "git.file"; threadId: string; path: string; diff: FileDiff | null; note?: string }
  | { t: "server.info"; info: ServerInfo }
  | { t: "folder.info"; cwd: string; repo: boolean; branch: string | null }
  /** The folder chosen in the dialog; null when it was cancelled. */
  | { t: "folder.chosen"; requestId: string; path: string | null; error?: string }
  /** Paths relative to `cwd`, with forward slashes, best match first. */
  | { t: "files"; cwd: string; query: string; files: string[] }
  | { t: "files.list"; cwd: string; files: string[]; error?: string }
  /**
   * `version` names the bytes read, for file.write; `readOnly` says why the
   * file can be shown but not edited (it isn't UTF-8 text).
   */
  | { t: "file.content"; cwd: string; path: string; text: string | null; note?: string; version?: string; readOnly?: string }
  /** The answer to files.grep, in file order; `truncated` when more lines matched than it carries. */
  | { t: "files.found"; requestId: string; cwd: string; query: string; matches: GrepMatch[]; truncated?: boolean; error?: string }
  /**
   * The answer to files.change: `path` is where the file or folder now is (for
   * create and rename). `noTrash` says a delete failed because this system has
   * no trash; sending it again with `permanent` deletes for good.
   */
  | { t: "files.changed"; requestId: string; cwd: string; change: FileChange; path?: string; error?: string; noTrash?: boolean }
  /** The answer to file.write: the new `version` once written, else `conflict` or `error`. */
  | { t: "file.saved"; requestId: string; cwd: string; path: string; version?: string; conflict?: boolean; error?: string }
  /** Output of a shell; `replayFor` marks the recent output sent to one terminal.open. */
  | { t: "terminal.output"; terminalId: string; data: string; replayFor?: string }
  /** The shell ended, or could not start (`error`). */
  | { t: "terminal.exit"; terminalId: string; code: number | null; error?: string }
  | { t: "commands"; cwd: string; commands: AgentCommand[] }
  | { t: "worktrees"; worktrees: MugenWorktree[] }
  /** Something finished that the user should hear about. */
  | { t: "notice"; message: string }
  | { t: "error"; message: string };

/** Where the desktop app's updater is, for Settings → About. */
export type UpdateState =
  | { status: "idle" }
  | { status: "checking" }
  | { status: "none"; checkedAt: string }
  | { status: "downloading"; version: string; percent: number }
  | { status: "ready"; version: string }
  | { status: "error"; message: string };

export interface UpdateInfo {
  /** False outside the installed app, where there is nothing to update. */
  enabled: boolean;
  /** Check on start and every few hours. */
  auto: boolean;
  /** The installed version. */
  version: string;
  state: UpdateState;
}

/** What the desktop app's preload offers the page, as `window.mugenDesktop`. */
export interface DesktopBridge {
  /** The system's folder dialog; null when cancelled. */
  chooseFolder(defaultPath?: string): Promise<string | null>;
  updates: {
    get(): Promise<UpdateInfo>;
    check(): Promise<void>;
    /** Quit, install the downloaded update and start again. */
    install(): Promise<void>;
    setAuto(on: boolean): Promise<UpdateInfo>;
    onChange(listener: (info: UpdateInfo) => void): () => void;
  };
}
