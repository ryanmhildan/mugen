# Mugen

One desktop for your coding agents. Mugen drives the agents you are already
signed in to (Claude Code, Antigravity and Codex) and shows them in one fast
interface, so you can research with one model and build with another.

> Stages 1–7 are done:
>
> - Claude, Antigravity and Codex threads with streaming and resume
> - Settings → Providers: sign-in status, updates and CLI paths
> - Settings: dark/light/system theme, accent colors, text size, chat width,
>   send key, defaults for new threads, desktop notifications, diff style,
>   archived threads and an About page
> - One event model for tool calls, file diffs and permissions
> - Switch provider mid-thread: the new agent gets the conversation so far
> - Research → Review → Execute: research with one model, approve the plan,
>   build it with another
> - Import Claude Code sessions and continue them as a branch
> - Ask first: approve or deny each edit and command as the agent asks
> - Changes panel: git status, per-file diffs and commit (pushing stays with you)
> - Desktop app (Electron) with a Windows installer

## Requirements

- Node.js 24+
- Claude Code, signed in: `claude auth login`
- Antigravity CLI 1.5.1 or newer (`agy update`), signed in with Google
- Codex CLI (`npm i -g @openai/codex`, or the Codex app), signed in: `codex login`

Mugen never sees your credentials. Each agent runs with its own official login.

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
shared event format, so the UI and storage never depend on a specific agent.

## Trademarks

Claude is a trademark of Anthropic. Antigravity and Gemini are trademarks of
Google. Codex, ChatGPT and GPT are trademarks of OpenAI. Their logos are shown only to mark which agent is in use (icons from
[LobeHub Icons](https://github.com/lobehub/lobe-icons), MIT). Mugen is an
independent project and is not affiliated with or endorsed by any of these companies.
