# Mugen

One desktop for your coding agents. Mugen drives the agents you are already
signed in to (Claude Code and Antigravity) and shows them in one fast
interface, so you can research with one model and build with another.

> Work in progress. Stages 1–6 of 7 are done:
>
> - Claude and Antigravity threads with streaming and resume
> - Settings → Providers: sign-in status, updates and CLI paths
> - One event model for tool calls, file diffs and permissions
> - Switch provider mid-thread: the new agent gets the conversation so far
> - Research → Review → Execute: research with one model, approve the plan,
>   build it with another
> - Import Claude Code sessions and continue them as a branch
> - Ask first: approve or deny each edit and command as the agent asks
> - Changes panel: git status, per-file diffs and commit (pushing stays with you)

## Requirements

- Node.js 24+
- Claude Code, signed in: `claude auth login`
- Antigravity CLI 1.5.1 or newer (`agy update`), signed in with Google

Mugen never sees your credentials. Each agent runs with its own official login.

## Run

```powershell
npm install
npm run dev
```

Open http://localhost:5180, pick a project folder and start a thread.

## How it works

```
Web UI (React)  ──WebSocket──  Server (Node)
                                ├─ Orchestrator: threads, turns, events
                                ├─ SQLite: threads and their history
                                └─ Provider adapters
                                    ├─ Claude: @anthropic-ai/claude-agent-sdk
                                    └─ Antigravity: ACP over `agy acp`
```

Every provider sits behind an adapter that turns its own protocol into one
shared event format, so the UI and storage never depend on a specific agent.
