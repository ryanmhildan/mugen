# How Mugen works

Mugen puts three coding agents behind one interface: Claude Code, Antigravity
(Gemini) and Codex. Each of them already runs on the user's machine with the
user's own subscription, and each speaks a different protocol. This document
is about how Mugen turns three protocols into one thread model, and about the
decisions behind it.

- [At a glance](#at-a-glance)
- [One turn, end to end](#one-turn-end-to-end)
- [Three protocols, one event model](#three-protocols-one-event-model)
- [Switching agents mid-thread](#switching-agents-mid-thread)
- [Research → Review → Execute](#research--review--execute)
- [Ask first](#ask-first)
- [Git and worktrees](#git-and-worktrees)
- [Importing Claude Code sessions](#importing-claude-code-sessions)
- [Desktop app, updates and releases](#desktop-app-updates-and-releases)
- [Trust boundaries](#trust-boundaries)
- [Testing](#testing)
- [Decisions and trade-offs](#decisions-and-trade-offs)

## At a glance

```mermaid
flowchart LR
  subgraph Desktop["Electron shell"]
    UI["Web UI<br/>React + Vite"]
  end
  UI <-- "WebSocket<br/>ClientMessage / ServerMessage" --> Server
  subgraph Server["Mugen server · Node, 127.0.0.1 only"]
    Orch["Orchestrator"]
    DB[("SQLite<br/>threads, events")]
    Git["git.ts · worktree.ts"]
    Orch --- DB
    Orch --- Git
    Orch --> Claude["Claude adapter"]
    Orch --> Agy["Antigravity adapter"]
    Orch --> Codex["Codex adapter"]
  end
  Claude -- "Agent SDK query()" --> CC["claude"]
  Agy -- "ACP, JSON-RPC on stdio" --> AG["agy acp"]
  Codex -- "JSON-RPC on stdio" --> CX["codex app-server"]
```

| Package | What it holds |
| --- | --- |
| [`packages/contracts`](../packages/contracts) | The wire types: `ClientMessage`, `ServerMessage`, `ThreadEvent`, `Thread`. Server and UI share them, so a change in one breaks the build of the other. |
| [`apps/server`](../apps/server) | The orchestrator, one adapter per provider, SQLite storage, git, worktrees and the Claude Code importer. Node 24 with `ws` and the built-in `node:sqlite`. |
| [`apps/web`](../apps/web) | The UI and its design system (tokens and primitives, shown at `#/design`). |
| [`apps/desktop`](../apps/desktop) | The Electron shell: starts the server, shows the UI, updates itself. |

The UI never sees a provider's own messages. Everything it renders is a
`ThreadEvent`, whichever agent produced it.

## One turn, end to end

```mermaid
sequenceDiagram
  participant UI
  participant O as Orchestrator
  participant DB as SQLite
  participant A as Adapter
  participant CLI as Agent CLI

  UI->>O: turn.send { threadId, text }
  O->>DB: append user event
  O-->>UI: event, thread (running)
  O->>A: runTurn({ text, cwd, model, effort, access, resumeSessionId })
  A->>CLI: start or resume the provider session
  loop while the agent works
    CLI-->>A: protocol messages
    A-->>O: AdapterEvent: session | delta | event
    O-->>UI: delta (streamed text, not stored)
    O->>DB: append ThreadEvent
    O-->>UI: event
  end
  A-->>O: turn_end
  O->>DB: save state, flow stage
  O-->>UI: thread (idle)
```

An adapter is an async generator:

```ts
interface ProviderAdapter {
  id: string;
  runTurn(input: TurnInput): AsyncIterable<AdapterEvent>;
}

type AdapterEvent =
  | { type: "session"; sessionId: string } // the provider's session, to resume later
  | { type: "delta"; text: string }        // streaming text, shown but not stored
  | { type: "event"; event: ThreadEvent }; // stored and broadcast
```

The orchestrator loops over that generator, stores what has to be stored,
broadcasts to every open window and updates the thread. It never branches on a
provider's name. A turn that throws, is stopped, or ends without saying so
still gets a `turn_end`, so a thread can't be left "running".

## Three protocols, one event model

| | Claude Code | Antigravity | Codex |
| --- | --- | --- | --- |
| How Mugen talks to it | `@anthropic-ai/claude-agent-sdk`, `query()` | `agy acp`, spawned per turn | `codex app-server`, spawned per turn |
| Wire format | SDK message objects | ACP: JSON-RPC lines on stdio | JSON-RPC lines on stdio |
| Session | SDK `session_id`, resumed with `resume` | `session/new` or `session/resume` | `thread/start` or `thread/resume` |
| Effort | SDK option | Part of the model id (`gemini-4-neon-high`) | `effort` on `turn/start` |
| Access levels | SDK permission modes | agy modes: `plan`, `default`, `auto` | sandbox + approval policy |
| Approvals (Ask first) | `canUseTool` callback | `session/request_permission` | `item/*/requestApproval` |
| File changes | Tool inputs (Edit, Write) mapped to diffs | Diffs in the completed `tool_call_update` | Unified diffs in `fileChange` items |
| Images | Base64 `image` blocks in a streamed user message | Base64 `image` blocks in `session/prompt` | `localImage` with the stored file's path |

The ACP client (`acp.ts`) is a small JSON-RPC line client. Codex's
app-server accepts the same framing, so both adapters share it.

Every adapter maps its tool calls to the same `ThreadEvent`:

```ts
type ThreadEvent =
  | { kind: "user"; text: string; images?: ImageAttachment[] }
  | { kind: "assistant"; text: string; model?: string }
  | { kind: "tool_call"; toolId: string; name: string; input: unknown;
      tool?: ToolKind; title?: string; paths?: string[]; command?: string; diffs?: FileDiff[] }
  | { kind: "tool_result"; toolId: string; output: string; isError: boolean; diffs?: FileDiff[] }
  | { kind: "handoff"; fromModel: string; toModel: string; reason: "switch" | "execute" }
  | { kind: "permission"; toolId?: string; title: string; outcome: "allowed" | "denied"; reason?: string }
  | { kind: "turn_end"; ok: boolean; error?: string; durationMs?: number; costUsd?: number };
```

`tool` is a shared kind (read, edit, execute, search, fetch, think, agent,
other), so the transcript can show "Edit src/app.ts" with a diff, or a shell
command, without knowing where it came from: Claude names its tools (`Edit`,
`Write`, `Bash`) and Mugen maps their inputs, ACP gives each tool call a
`kind` of its own, and Codex reports items such as `commandExecution` and
`fileChange`. The mapping code is pure, which is why most of the tests cover
it.

Images sent with a message are checked by their bytes (PNG, JPEG, GIF or
WebP, at most 4 of 5 MB each), stored in `<MUGEN_HOME>/attachments/<thread>/`
and served back at `/attachments/<thread>/<id>`. The event keeps only their
ids and names. A handoff mentions them as `[image: name]`.

File mentions need no protocol at all. Typing `@` in the composer asks the
server for the folder's files (git's list without ignored files, or a walk
of the folder), and picking one writes `@path` into the message. Every agent
reads the path as text and opens the file with its own tools.

Events are append-only rows with a sequence number. Fields were added over
time (`tool`, `paths`, `diffs`), so readers treat them as optional and old
threads still render.

## Switching agents mid-thread

A thread can move from one provider's model to another's. The new agent has no
session to resume, so Mugen gives it the conversation so far:

```mermaid
flowchart LR
  A["Thread on Gemini<br/>providerSessionId = acp-…"] -- "pick a Claude model" --> B["handoff event<br/>session cleared"]
  B --> C["Next turn:<br/>transcript + new message"]
  C --> D["Claude starts a new session<br/>providerSessionId = sdk-…"]
```

`handoff.ts` writes the transcript as plain text (messages, tool calls and
their results), capped at 60 000 characters. When it is too long, it keeps
the first message, which usually says what the task is, and the most recent
ones. The transcript the user sees keeps the plain message; only the agent
gets the context.

## Research → Review → Execute

A thread can start as a flow: one model researches, the user reviews its
plan, another model builds it.

```mermaid
stateDiagram-v2
  [*] --> research: thread.create with flow
  research --> review: turn ends ok and wrote a plan
  research --> research: turn ends without a plan
  review --> research: user asks for changes
  review --> execute: flow.execute (optional note)
  execute --> done: turn ends
  done --> [*]
```

Research runs in plan mode, so it can't change files, and messages are
wrapped in a research prompt. Approving the plan switches the thread to the
execute model with its own access level. That is a handoff like any other,
so the execute model gets the research as context.

## Ask first

With access set to Ask first, every edit and command waits for the user.
Adapters get one callback:

```ts
askPermission(ask: PermissionAsk): Promise<boolean>
```

The orchestrator turns the request into a `PermissionRequest` on
`thread.waiting`, every window shows the card, and the first answer
(`permission.answer`) resolves the promise. Stopping the turn refuses whatever
is still waiting. Each answer is stored once as a `permission` event. Claude
also lists its refusals at the end of a turn, so the orchestrator drops those
duplicates.

## Git and worktrees

Mugen runs the user's own `git`. The Changes panel shows `status --porcelain`,
a diff of each file against `HEAD`, and commits with `add -A`. A file diff is
capped at 300 KB, binary files are skipped, and a requested path must stay
inside the thread's folder. Mugen never pushes.

A thread can work in its own worktree, so several agents can change one
repository at the same time:

```mermaid
flowchart TB
  R["repo, on main<br/>(your checkout, untouched)"]
  R -- "git worktree add -b mugen/1a2b3c4d" --> W1["~/.mugen/worktrees/repo-hash/1a2b3c4d<br/>thread A"]
  R -- "git worktree add -b mugen/5e6f7a8b" --> W2["~/.mugen/worktrees/repo-hash/5e6f7a8b<br/>thread B"]
  W1 -- "Merge into main<br/>(merge --no-ff, undone on conflict)" --> R
```

- The thread's folder is the same subfolder inside its worktree
  (`rev-parse --show-prefix`), so git, diffs and the agent all work there.
- Merging happens in the repository's own checkout, only when it is on the
  base branch and clean. A merge with conflicts is aborted, so the
  repository is never left half-merged.
- Deleting a thread removes its worktree only when it is clean; the branch is
  always kept. Settings → Worktrees lists every `mugen/*` branch and removes
  leftovers after saying what would be lost.
- Paths are compared by their real names (`realpathSync.native`): Windows can
  spell the same folder `C:\Users\RUNNER~1` and `C:\Users\runneradmin`, which
  is how the first CI run on Windows failed.

## Importing Claude Code sessions

The importer lists `~/.claude/projects/<folder>/<id>.jsonl` by reading only the
first and last 256 KB of each file, so a long history doesn't slow the list
down. Importing converts the whole file into events: typed user text, assistant
text, tool calls and results. System reminders, sidechains and thinking are
left out. The thread's first turn resumes the session with `forkSession`, so
Claude Code's own session file is never changed. Mugen only reads these files.

## Desktop app, updates and releases

The Electron main process starts the server as a separate Node process
(Electron's own binary with `ELECTRON_RUN_AS_NODE=1`) on a fixed port, so the
page's origin, and with it saved preferences, stays the same between runs.
The server bundle and the built UI sit outside the asar archive. The installer
uses the user's installed `claude` instead of shipping the SDK's own 360 MB
copy, which keeps it near 120 MB.

The page runs sandboxed with context isolation. The preload script exposes one
object, `window.mugenDesktop`, with four update functions, and the main process
answers only its own window.

Updates come from GitHub Releases through `electron-updater`: a check on start
and every four hours, a background download, and a silent install on restart
or quit. Pushing a tag such as `v0.3.0` runs
[`release.yml`](../.github/workflows/release.yml): it checks that the tag
matches the version, runs typecheck and tests, builds the Windows installer
and the Linux AppImage and `.deb`, and opens a draft release with the update
metadata and SHA-256 checksums. A person publishes it.

## Trust boundaries

- **No credentials.** Mugen never reads, stores or forwards Claude, Google or
  OpenAI tokens and offers no login of its own. Each agent runs through its
  official CLI or SDK with the user's own sign-in. Sign in opens the CLI's own
  login in a terminal window, so Mugen never sees what is typed there.
- **Local only.** The server binds to `127.0.0.1` and checks the WebSocket
  `Origin`. Remote access stays closed until it has authentication.
- **Access levels are the agent's own.** Plan only, Ask first, Accept edits and
  Full access map to each CLI's own modes and sandboxes, instead of Mugen
  trying to police commands itself.
- **Git stays in the user's hands.** Mugen commits and merges only when asked,
  never pushes, and refuses to remove folders outside its own worktree folder.

## Testing

Tests use `node:test` with `tsx` and need no agent, network or sign-in. They
cover the code most likely to break quietly: tool mapping for each provider,
handoff transcripts, the importer, git status and diffs, worktrees (create,
merge, conflicts, cleanup) and the terminal launcher. A setup file points
`MUGEN_HOME` and `CLAUDE_CONFIG_DIR` at temp folders before anything loads,
so no test can open the user's own data. CI runs typecheck, tests and the web
build on Windows and Ubuntu.

## Decisions and trade-offs

- **The official CLIs, not the APIs.** Driving `claude`, `agy` and `codex`
  means using the subscriptions people already pay for, with the agents'
  own tools, sandboxes and approvals. The cost is three protocols to follow
  as they change, which the adapter boundary contains.
- **One process per turn for agy and Codex.** Spawning per turn and resuming
  the session is slower to start than a long-lived process, but a crashed or
  stuck agent can't take other threads with it, and there is no process
  lifecycle to manage.
- **Transcript handoff instead of shared memory.** A new provider gets a
  text transcript, not the old agent's internal state. It loses some detail
  (the 60 000-character cap) but works between any two agents.
- **A WebSocket and an event log.** Every window gets the same events, a
  reconnecting window re-reads the thread from SQLite, and the transcript is
  rebuilt from stored events instead of from UI state.
- **SQLite from Node itself.** `node:sqlite` needs no native module, so the
  server bundles into one file and the desktop app needs no rebuild step.
- **Worktrees over branches in place.** Switching branches in the user's own
  checkout would disturb their work and other threads. A worktree per thread
  costs disk space but keeps every thread and the user's checkout apart.
