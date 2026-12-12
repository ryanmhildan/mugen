<div align="center">

<img src="apps/web/public/favicon.svg" width="72" height="72" alt="Mugen logo">

# Mugen

**One desktop for your coding agents.**

[Features](#what-you-get) ·
[Download](https://github.com/ryanmhildan/mugen/releases/latest) ·
[Install](#install) ·
[How it works](#how-it-works) ·
[Roadmap](#roadmap)

[![CI](https://github.com/ryanmhildan/mugen/actions/workflows/ci.yml/badge.svg)](https://github.com/ryanmhildan/mugen/actions/workflows/ci.yml)
![Node.js 24+](https://img.shields.io/badge/Node.js-24%2B-3c873a)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6)
![Electron](https://img.shields.io/badge/Electron-45-47848f)
![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20Linux-a593ff)
[![MIT License](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

</div>

![Mugen on start: recent threads, and a new thread ready for a project folder](docs/screenshots/start.png)

Mugen runs the coding agents on your machine and gives them one fast
interface. Research a change with Gemini, review the plan, then let Claude or
Codex build it, all in the same thread.

It works with **Claude Code**, **Antigravity**, **Codex** and **OpenCode**.
Each one runs through its own official CLI and your own sign-in, so Mugen
never sees a token or a password. Through OpenCode you can also use models
from providers that sell API keys (Groq, OpenRouter, any OpenAI-compatible
service): the key stays in OpenCode's config, not in Mugen. **Kiro**,
**Grok Build** and **Muse Code** run through the same ACP adapter (Grok Build
and Muse Code are still experimental).

### Research → Review → Execute

![Gemini researches the task, the plan waits for review, then Claude builds it](docs/screenshots/demo.gif)

<sub>A replay of a real run: Gemini 4 Carbon researched the task, the plan was
reviewed, and Claude Sonnet 5.5 made the change with the research as context.</sub>

## What you get

- **Your subscriptions.** Mugen drives the agents you are already signed in to.
  It has no login of its own and resells nothing.
- **Every agent in one place.** Switch models in the middle of a thread. The new
  agent gets the conversation so far as context.
- **Research → Review → Execute.** One model researches in plan mode, you review
  the plan, another model builds it with the access you choose.
- **You stay in control.** Plan only, Ask first, Accept edits or Full access.
  In Ask first, every edit and command waits for your approval.
- **Git built in.** See changed files and their diffs, then commit with one
  button. Pushing stays with you.
- **Parallel threads, one repository.** Give a thread its own git worktree and
  branch, so several agents can change the same project without overwriting
  each other. Merge a thread's commits back with one button, and clean up old
  branches in Settings.
- **Code, terminals and browsers beside the chat.** A side panel with tabs:
  the thread's changes, a diff tab for any changed file, its files with
  syntax highlighting (search inside them, edit, add, rename and delete
  them right there), as many real shells in the project folder as you
  need (they keep running while you switch threads) and as many browser tabs, for
  the app the agent is building. Press + to add one, as in a browser, and
  drag tabs to reorder them. Click a file path in the chat or in Review to
  open it there.
- **Show, don't describe.** Paste, drop or attach screenshots and other images,
  and every agent sees them. Type `@` to mention a file of the project.
- **Commands at hand.** Type `/` to switch the access level, open a new
  thread or a panel, or run Claude Code's own commands and skills.
- **Bring your history.** Import Claude Code sessions and continue them as a
  branch. The original session is never changed.
- **Made to be used all day.** Two styles (Winter, with snow settling on the
  chat bar and frost on it, and Night), dark, light or system theme, accent
  colors, text size, send key, desktop notifications and an archive.

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/review.png" alt="Research finished, the plan waits for review"></td>
    <td width="50%"><img src="docs/screenshots/models.png" alt="The model picker with Claude, Antigravity and Codex models"></td>
  </tr>
  <tr>
    <td align="center"><sub>Review the plan before another model builds it</sub></td>
    <td align="center"><sub>Every model and its reasoning effort in one picker</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/changes.png" alt="The Changes panel with a file diff"></td>
    <td width="50%"><img src="docs/screenshots/light.png" alt="A Gemini thread in the light theme"></td>
  </tr>
  <tr>
    <td align="center"><sub>Git status and per-file diffs</sub></td>
    <td align="center"><sub>Light theme with the jade accent</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/commands.png" alt="The / menu with Mugen's commands and Claude Code commands and skills"></td>
    <td width="50%"><img src="docs/screenshots/night.png" alt="A thread in the Night style with the wisteria accent"></td>
  </tr>
  <tr>
    <td align="center"><sub>Type / for Mugen's and Claude Code's commands</sub></td>
    <td align="center"><sub>The Night style, without snow</sub></td>
  </tr>
</table>

## Install

Download Mugen from
[Releases](https://github.com/ryanmhildan/mugen/releases/latest), or build
from source with [Node.js 24](https://nodejs.org) or newer. Either way you
need at least one agent below.

| System | Download |
| --- | --- |
| Windows | `Mugen-Setup-<version>.exe` |
| Ubuntu, Debian | `Mugen-<version>-amd64.deb`: `sudo apt install ./Mugen-<version>-amd64.deb` |
| Other Linux | `Mugen-<version>-x86_64.AppImage`: `chmod +x` it and run it |

Linux builds start with 0.3.0. On Ubuntu 24.04 and newer,
use the `.deb`: an AppImage can't use Chromium's sandbox there and only starts
with `--no-sandbox`. The Windows installer and the AppImage update themselves.

### Set up an agent

| Agent | Install | Sign in |
| --- | --- | --- |
| Claude Code | [Claude Code](https://claude.com/product/claude-code) | `claude auth login` |
| Antigravity | Antigravity CLI 1.5.1 or newer (`agy update`) | run `agy` and sign in with Google |
| Codex | `npm i -g @openai/codex`, or the Codex app | `codex login` |
| OpenCode | `npm i -g opencode-ai` (1.18.0 or newer) | `opencode auth login` for each provider you add |
| Kiro | [Kiro CLI](https://kiro.dev/docs/cli/) | `kiro-cli login` |
| Grok Build | [Grok Build](https://docs.grok.com/build/overview) | `grok login` |
| Muse Code | [Muse Code](https://dev.meta.ai/docs/muse-code) | run `muse` and sign in (`/login`) |

Settings → Providers shows which agents Mugen found, their version and whether
you are signed in. You can update them, sign in or out, and point Mugen at a
different binary from there.

![Settings → Providers with Claude, Antigravity and Codex signed in](docs/screenshots/settings-providers.png)

### Run in the browser

```powershell
git clone https://github.com/ryanmhildan/mugen.git
cd mugen
npm install
npm run dev
```

Open http://localhost:5180, pick a project folder and start a thread.

On Linux, `npm install` compiles the terminal's native module (node-pty), so it
needs Python, `make` and a C++ compiler (`sudo apt install build-essential python3`).

### Desktop app

```powershell
npm run desktop       # build and open the Electron app
npm run dist          # installer for this OS in apps/desktop/release
```

The desktop app runs the same server in the background and uses the Claude
Code you installed, so the installer stays small (about 120 MB).

### Checks

```powershell
npm run typecheck
npm test              # node:test, no agent or network needed
```

GitHub Actions runs both, plus the web build, on Windows and Linux for every
push.

## How it works

The full write-up, with diagrams of a turn, the three protocols, handoff,
worktrees and the trust boundaries, is in
[docs/architecture.md](docs/architecture.md).

```
Web UI (React)  ──WebSocket──  Server (Node)
                                ├─ Orchestrator: threads, turns, events
                                ├─ SQLite: threads and their history
                                └─ Provider adapters
                                    ├─ Claude: @anthropic-ai/claude-agent-sdk
                                    ├─ Antigravity: ACP over `agy acp`
                                    ├─ OpenCode: ACP over `opencode acp`
                                    ├─ Kiro, Grok Build, Muse Code: ACP, models read from the agent
                                    └─ Codex: JSON-RPC over `codex app-server`
```

Every provider sits behind an adapter that turns its own protocol into one
shared event format: messages, tool calls with their paths, commands and
diffs, and permission answers. The UI and the database never depend on a
specific agent. When a thread switches provider, the transcript so far is
handed to the new agent as context.

| Folder | What it holds |
| --- | --- |
| [`packages/contracts`](packages/contracts) | Wire types shared by the server and its clients |
| [`apps/server`](apps/server) | Orchestrator, provider adapters, git, session import (Node, `ws`, `node:sqlite`) |
| [`apps/web`](apps/web) | React + Vite UI and the design system, shown at `#/design` |
| [`apps/desktop`](apps/desktop) | Electron shell, auto-update, Windows and Linux installers |

**Security.** The server listens on `127.0.0.1` only and accepts WebSocket
connections from local pages only. Mugen never reads, stores or forwards
agent credentials. Data lives in `~/.mugen/mugen.db` (set `MUGEN_HOME` to move
it).

## Roadmap

- [x] Claude, Antigravity and Codex adapters with streaming and resume
- [x] OpenCode on a shared ACP adapter, with the models set up in it
- [x] Kiro on the same adapter
- [ ] Grok Build and Muse Code checked with their real CLIs
- [x] Shared event model for tool calls, diffs and permissions
- [x] Switch provider mid-thread, Research → Review → Execute
- [x] Import Claude Code sessions
- [x] Ask first approvals, Changes panel, commit
- [x] Electron app, Windows installer, settings
- [x] Tests and CI on Windows and Linux
- [x] v0.1.0 release with a Windows installer
- [x] A git worktree and branch per thread
- [x] Auto-update from GitHub Releases
- [x] v0.2.0 release: worktrees and auto-update
- [x] Linux builds (AppImage, .deb) and releases built by GitHub Actions
- [x] Image attachments for every agent
- [x] v0.3.0 release: image attachments, first Linux builds
- [x] Mention files with `@` in the composer
- [x] Project folder from recent folders or the system's folder dialog
- [x] v0.4.0 release: `@` mentions, folder picker, Winter and Night styles
- [x] Slash commands: Mugen's own, and Claude Code's commands and skills
- [x] v0.5.0 release: slash commands, compaction in the transcript
- [x] Side panel: review, files, terminals and browsers
- [x] v0.6.0 release: side panel, Kiro, Grok Build and Muse Code
- [x] Open file paths from the chat in the Files tab
- [x] Reasoning levels for OpenCode models
- [x] v0.6.1 release: clickable paths, OpenCode reasoning
- [x] Open Review files in the Files tab; move side panel tabs
- [x] v0.6.2 release: Review to Files, tab order, subfolder diffs
- [x] Diff tabs; edit and save files in the Files tab
- [x] v0.6.3 release: diff tabs, editing in Files
- [x] Search inside files; unsaved edits survive a restart
- [x] Add, rename and delete files and folders in the Files tab
- [x] v0.6.4 release: search inside files, file management, saved drafts
- [ ] macOS builds
- [ ] Remote access with authentication

## About the name

無限 (*mugen*) means "without limit" in Japanese. The logo is one unbroken
loop: one interface, any agent.

## License

Mugen's source code is licensed under the [MIT License](LICENSE). The license
covers the code only, not the Mugen name and logo or the agents' logos.

## Trademarks

Claude is a trademark of Anthropic. Antigravity and Gemini are trademarks of
Google. Codex, ChatGPT and GPT are trademarks of OpenAI. Kiro is a product of
Amazon Web Services, Grok of xAI and Muse of Meta. Their logos appear
only to show which agent is in use (icons from
[LobeHub Icons](https://github.com/lobehub/lobe-icons), MIT). Mugen is an
independent project and is not affiliated with or endorsed by any of these
companies.
