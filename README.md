# Mugen

One desktop for your coding agents. Mugen drives the agents you are already
signed in to (Claude Code today, Antigravity next) and shows them in one fast
interface, so you can research with one model and build with another.

> Work in progress. Stage 1 of 7: Claude threads with streaming and resume.

## Requirements

- Node.js 24+
- Claude Code, signed in: `claude auth login`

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
                                    └─ Claude: @anthropic-ai/claude-agent-sdk
```

Every provider sits behind an adapter that turns its own protocol into one
shared event format, so the UI and storage never depend on a specific agent.
