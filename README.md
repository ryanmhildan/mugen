# Mugen

One desktop for your coding agents. Mugen drives the agents you are already
signed in to (Claude Code, Antigravity and Codex) and shows them in one fast
interface, so you can research with one model and build with another.

![A thread: tool calls, an inline diff, a blocked command and a handoff from Codex to Claude](docs/screenshots/thread.png)

## Features

- **Three agents, one thread list.** Claude, Antigravity (Gemini) and Codex
  threads stream live and resume where they left off.
- **Switch provider mid-thread.** Pick another model and the new agent gets the
  conversation so far as context.
- **Research → Review → Execute.** One model researches in plan mode, you review
  the plan, another model builds it.
- **Ask first.** Approve or deny each edit and command as the agent asks for it,
  or choose Plan only, Accept edits or Full access.
- **Changes panel.** Git status, per-file diffs and commit. Pushing stays with
  you.
- **Import Claude Code sessions** from `~/.claude/projects` and continue them
  as a branch; the original session file is never changed.
- **Settings.** Providers (sign-in status, updates, CLI paths), dark, light or
  system theme, accent colors, text size, send key, defaults for new threads,
  desktop notifications, diff style and an archive.
- **Desktop app** (Electron) with a Windows installer.

| Review the plan before it is built | Pick any model and its reasoning effort |
| --- | --- |
| ![Research finished, the plan waits for review](docs/screenshots/review.png) | ![The model picker with Claude, Antigravity and Codex](docs/screenshots/models.png) |
| **Git changes and diffs per file** | **Light theme** |
| ![The Changes panel with a file diff](docs/screenshots/changes.png) | ![A Gemini thread in the light theme](docs/screenshots/light.png) |

![Settings: each provider with its version, sign-in and plan](docs/screenshots/settings-providers.png)

## Requirements

- Node.js 24+
- Claude Code, signed in: `claude auth login`
- Antigravity CLI 1.5.1 or newer (`agy update`), signed in with Google
- Codex CLI (`npm i -g @openai/codex`, or the Codex app), signed in: `codex login`

You need only the agents you want to use. Mugen never sees your credentials:
each agent runs with its own official login.

## Run

```powershell
npm install
npm run dev
```

Open http://localhost:5180, pick a project folder and start a thread.

### Desktop app

```powershell
npm run desktop       # build and open the Electron app
npm run dist          # Windows installer in apps/desktop/release
```

The desktop app runs the same server in the background and uses the Claude
Code you installed (`claude`), so the installer stays small.

## How it works

```
Web UI (React)  ──WebSocket──  Server (Node)
                                ├─ Orchestrator: threads, turns, events
                                ├─ SQLite: threads and their history
                                └─ Provider adapters
                                    ├─ Claude: @anthropic-ai/claude-agent-sdk
                                    ├─ Antigravity: ACP over `agy acp`
                                    └─ Codex: JSON-RPC over `codex app-server`
```

Every provider sits behind an adapter that turns its own protocol into one
shared event format (messages, tool calls with paths, commands and diffs,
permission answers), so the UI and storage never depend on a specific agent.
When a thread switches provider, the transcript so far goes to the new agent
as context.

| Folder | What it holds |
| --- | --- |
| `packages/contracts` | Wire types shared by server and clients |
| `apps/server` | Node + `ws` + `node:sqlite`: orchestrator, adapters, git, import |
| `apps/web` | React + Vite UI and the design system (`#/design`) |
| `apps/desktop` | Electron shell and installer |

The server listens on 127.0.0.1 only and checks the WebSocket origin. Data
lives in `~/.mugen/mugen.db` (`MUGEN_HOME` to change it).

## Trademarks

Claude is a trademark of Anthropic. Antigravity and Gemini are trademarks of
Google. Codex, ChatGPT and GPT are trademarks of OpenAI. Their logos are shown
only to mark which agent is in use (icons from
[LobeHub Icons](https://github.com/lobehub/lobe-icons), MIT). Mugen is an
independent project and is not affiliated with or endorsed by any of these
companies.
