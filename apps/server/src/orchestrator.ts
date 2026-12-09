import { randomUUID } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import {
  findModel,
  type Effort,
  type FlowSetup,
  type PermissionRequest,
  type PermissionMode,
  type ImageUpload,
  type ProviderId,
  type ServerMessage,
  type StoredEvent,
  type Thread,
} from "@mugen/contracts";
import * as db from "./db.ts";
import { listClaudeSessions, readClaudeSession } from "./importer.ts";
import { executePrompt, researchPrompt, transcriptContext, withContext } from "./handoff.ts";
import { antigravityAdapter } from "./providers/antigravity.ts";
import { opencodeAdapter } from "./providers/opencode.ts";
import { ACP_CLI_AGENTS, acpCliAdapter } from "./providers/acp-agents.ts";
import { codexAdapter } from "./providers/codex.ts";
import { claudeAdapter } from "./providers/claude.ts";
import { getProviderSettings } from "./providers/settings.ts";
import type { PermissionAsk, ProviderAdapter } from "./providers/types.ts";
import { createWorktree, removeWorktree } from "./worktree.ts";
import { deleteAttachments, saveImages, type TurnImage } from "./attachments.ts";

const adapters: Record<ProviderId, ProviderAdapter> = {
  claude: claudeAdapter,
  antigravity: antigravityAdapter,
  codex: codexAdapter,
  opencode: opencodeAdapter,
  ...(Object.fromEntries(ACP_CLI_AGENTS.map((a) => [a.id, acpCliAdapter(a)])) as Record<"kiro" | "grok" | "muse", ProviderAdapter>),
};

function requireModel(id: string) {
  const model = findModel(id);
  if (!model) throw new Error(`Unknown model: ${id}`);
  return model;
}

function requireEnabled(provider: ProviderId): void {
  if (!getProviderSettings(provider).enabled) {
    throw new Error("This provider is turned off. Turn it on in Settings → Providers.");
  }
}

type Broadcast = (msg: ServerMessage) => void;

export class Orchestrator {
  private running = new Map<string, AbortController>();
  /** Questions waiting for the user, per thread. */
  private waiting = new Map<string, Map<string, { request: PermissionRequest; answer: (allow: boolean) => void }>>();

  constructor(private broadcast: Broadcast) {}

  private withState(t: db.ThreadRecord): Thread {
    return {
      ...t,
      running: this.running.has(t.id),
      waiting: [...(this.waiting.get(t.id)?.values() ?? [])].map((w) => w.request),
    };
  }

  listThreads(): Thread[] {
    return db.listThreads().map((t) => this.withState(t));
  }

  getThread(id: string): Thread {
    const t = db.getThread(id);
    if (!t) throw new Error(`Thread ${id} not found`);
    return this.withState(t);
  }

  history(id: string): StoredEvent[] {
    return db.listEvents(id);
  }

  async createThread(input: {
    cwd: string;
    model: string;
    effort: Effort;
    permissionMode: PermissionMode;
    flow?: FlowSetup;
    worktree?: boolean;
  }): Promise<Thread> {
    const folder = input.cwd.trim();
    if (!folder || !existsSync(folder) || !statSync(folder).isDirectory()) {
      throw new Error(`Folder not found: ${folder || "(empty)"}`);
    }
    // In a flow the thread starts on the research model, read-only.
    const flow = input.flow;
    if (flow) requireEnabled(requireModel(flow.execute.model).provider);
    const modelId = flow ? flow.research.model : input.model;
    const model = requireModel(modelId);
    requireEnabled(model.provider);
    const id = randomUUID();
    // Checked last, so a refused thread leaves no worktree behind.
    const own = input.worktree ? await createWorktree(folder, id) : null;
    const cwd = own?.cwd ?? folder;
    const now = new Date().toISOString();
    const record: db.ThreadRecord = {
      id,
      title: "New thread",
      archivedAt: null,
      provider: model.provider,
      model: modelId,
      effort: flow ? flow.research.effort : input.effort,
      cwd,
      permissionMode: flow ? "plan" : input.permissionMode,
      providerSessionId: null,
      importedFrom: null,
      worktree: own?.worktree ?? null,
      flow: flow
        ? {
            research: { model: flow.research.model, effort: flow.research.effort },
            execute: {
              model: flow.execute.model,
              effort: flow.execute.effort,
              permissionMode: flow.execute.permissionMode,
            },
            stage: "research",
          }
        : null,
      createdAt: now,
      updatedAt: now,
    };
    db.insertThread(record);
    const thread = this.withState(record);
    this.broadcast({ t: "thread", thread });
    return thread;
  }

  updateThread(
    id: string,
    patch: { model?: string; effort?: Effort; permissionMode?: PermissionMode; title?: string },
  ): void {
    const thread = this.getThread(id);
    const { model, effort, permissionMode, title } = patch;
    if (model && requireModel(model).provider !== thread.provider) {
      // Another provider can't continue this session: start a new one there
      // and hand the transcript over on the next turn.
      this.switchModel(thread, model, "switch");
      db.updateThread(id, { effort, permissionMode, title });
    } else {
      db.updateThread(id, { model, effort, permissionMode, title });
    }
    this.broadcast({ t: "thread", thread: this.getThread(id) });
  }

  private switchModel(thread: Thread, modelId: string, reason: "switch" | "execute"): void {
    if (thread.running) throw new Error("Wait for this turn to finish, or stop it, before switching models.");
    const model = requireModel(modelId);
    requireEnabled(model.provider);
    db.updateThread(thread.id, { provider: model.provider, model: modelId, providerSessionId: null });
    this.record(thread.id, { kind: "handoff", fromModel: thread.model, toModel: modelId, reason });
  }

  /** Review approved: move to the execute model and build the plan. */
  flowExecute(id: string, note?: string): void {
    const thread = this.getThread(id);
    const flow = thread.flow;
    if (!flow || flow.stage !== "review") throw new Error("There is no plan waiting for review in this thread.");
    if (thread.model !== flow.execute.model) this.switchModel(thread, flow.execute.model, "execute");
    db.updateThread(id, {
      effort: flow.execute.effort,
      permissionMode: flow.execute.permissionMode,
      flow: { ...flow, stage: "execute" },
    });
    this.sendTurn(id, executePrompt(note));
  }

  listImportable() {
    return listClaudeSessions(db.threadsBySession());
  }

  /** Copies a Claude Code session into a thread, or returns the thread that already has it. */
  importClaude(sessionId: string): Thread {
    const existing = db.threadsBySession().get(sessionId);
    if (existing) return this.getThread(existing);
    const session = readClaudeSession(sessionId);
    const record: db.ThreadRecord = {
      id: randomUUID(),
      title: session.title,
      provider: "claude",
      model: session.model,
      effort: "medium",
      cwd: session.cwd,
      permissionMode: "acceptEdits",
      providerSessionId: sessionId,
      importedFrom: sessionId,
      worktree: null,
      archivedAt: null,
      flow: null,
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
    };
    db.insertThread(record);
    db.insertEvents(record.id, session.events);
    const thread = this.withState(record);
    this.broadcast({ t: "thread", thread });
    return thread;
  }

  flowLeave(id: string): void {
    const thread = this.getThread(id);
    if (thread.running) throw new Error("Wait for this turn to finish first.");
    db.updateThread(id, { flow: null });
    this.broadcast({ t: "thread", thread: this.getThread(id) });
  }

  archiveThread(id: string, archived: boolean): void {
    const thread = this.getThread(id);
    if (archived && thread.running) throw new Error("Stop the thread before archiving it.");
    db.setArchived(id, archived ? new Date().toISOString() : null);
    this.broadcast({ t: "thread", thread: this.getThread(id) });
  }

  /** Deletes a thread. Returns a note about its worktree, if it had one. */
  async deleteThread(id: string): Promise<string | null> {
    const thread = this.getThread(id);
    this.running.get(id)?.abort();
    db.deleteThread(id);
    deleteAttachments(id);
    this.broadcast({ t: "thread.deleted", threadId: id });
    if (!thread.worktree) return null;
    // The agent may still be stopping; give it a moment to let go of files.
    if (thread.running) await new Promise((r) => setTimeout(r, 1500));
    return (await removeWorktree(thread.worktree)).message;
  }

  interrupt(id: string): void {
    this.running.get(id)?.abort();
  }

  /** Puts an agent's question to the user and waits for the answer. */
  private ask(threadId: string, ask: PermissionAsk, signal: AbortSignal): Promise<boolean> {
    if (signal.aborted) return Promise.resolve(false);
    const request: PermissionRequest = { ...ask, id: randomUUID(), askedAt: new Date().toISOString() };
    return new Promise<boolean>((resolve) => {
      const list = this.waiting.get(threadId) ?? new Map<string, { request: PermissionRequest; answer: (allow: boolean) => void }>();
      this.waiting.set(threadId, list);
      const done = (allow: boolean, reason: string) => {
        if (!list.delete(request.id)) return;
        signal.removeEventListener("abort", onAbort);
        this.record(threadId, {
          kind: "permission",
          ...(request.toolId ? { toolId: request.toolId } : {}),
          title: request.title,
          outcome: allow ? "allowed" : "denied",
          reason,
        });
        this.broadcast({ t: "thread", thread: this.getThread(threadId) });
        resolve(allow);
      };
      const onAbort = () => done(false, "Stopped before an answer");
      signal.addEventListener("abort", onAbort, { once: true });
      list.set(request.id, { request, answer: (allow) => done(allow, allow ? "You allowed it" : "You declined it") });
      this.broadcast({ t: "thread", thread: this.getThread(threadId) });
    });
  }

  answerPermission(threadId: string, requestId: string, allow: boolean): void {
    const pending = this.waiting.get(threadId)?.get(requestId);
    if (!pending) throw new Error("That request was already answered.");
    pending.answer(allow);
  }

  private record(threadId: string, event: StoredEvent["event"]): void {
    this.broadcast({ t: "event", threadId, event: db.appendEvent(threadId, event) });
  }

  /** Starts a turn in the background. Progress reaches clients as broadcasts. */
  sendTurn(threadId: string, text: string, uploads: ImageUpload[] = []): void {
    const thread = this.getThread(threadId);
    if (thread.running) throw new Error("This thread is already working. Stop it first.");
    const prompt = text.trim();
    if (!prompt && uploads.length === 0) return;

    requireEnabled(thread.provider);
    const adapter = adapters[thread.provider];
    if (!adapter) throw new Error(`No adapter for provider ${thread.provider}`);

    // Checked and stored first: a refused image leaves the thread as it was.
    const images = uploads.length ? saveImages(threadId, uploads) : null;

    if (thread.title === "New thread") {
      db.updateThread(threadId, { title: prompt.replace(/\s+/g, " ").slice(0, 60) || "Image" });
    }

    // What the agent gets can differ from what the transcript shows.
    let agentPrompt = prompt;
    if (thread.flow && (thread.flow.stage === "research" || thread.flow.stage === "review")) {
      // Messages before the plan is approved refine the research.
      agentPrompt = researchPrompt(prompt);
      if (thread.flow.stage === "review") db.updateThread(threadId, { flow: { ...thread.flow, stage: "research" } });
    }
    if (!thread.providerSessionId) {
      const context = transcriptContext(db.listEvents(threadId));
      if (context) agentPrompt = withContext(context, agentPrompt);
    }
    this.record(threadId, { kind: "user", text: prompt, ...(images ? { images: images.stored } : {}) });

    const controller = new AbortController();
    this.running.set(threadId, controller);
    const current = this.getThread(threadId);
    this.broadcast({ t: "thread", thread: current });

    void this.runTurn(adapter, current, agentPrompt, images?.turn ?? [], controller);
  }

  private async runTurn(
    adapter: ProviderAdapter,
    thread: Thread,
    prompt: string,
    images: TurnImage[],
    controller: AbortController,
  ): Promise<void> {
    // Recorded last, once the thread is free again, so a client that sends the
    // next message as soon as it sees turn_end isn't told the thread is busy.
    let end: Extract<StoredEvent["event"], { kind: "turn_end" }> | null = null;
    // A research step only goes to review when it wrote something to review.
    let wrote = false;
    const answered = new Set<string>();
    const ask = (a: PermissionAsk) => {
      if (a.toolId) answered.add(a.toolId);
      return this.ask(thread.id, a, controller.signal);
    };
    try {
      for await (const ev of adapter.runTurn({
        text: prompt,
        ...(images.length ? { images } : {}),
        cwd: thread.cwd,
        model: thread.model,
        effort: thread.effort,
        permissionMode: thread.permissionMode,
        resumeSessionId: thread.providerSessionId,
        // An imported session is still Claude Code's own: branch off it.
        forkSession: thread.importedFrom !== null && thread.providerSessionId === thread.importedFrom,
        signal: controller.signal,
        askPermission: ask,
      })) {
        if (ev.type === "session") {
          if (ev.sessionId !== thread.providerSessionId) {
            db.updateThread(thread.id, { providerSessionId: ev.sessionId });
            thread.providerSessionId = ev.sessionId;
          }
        } else if (ev.type === "delta") {
          this.broadcast({ t: "delta", threadId: thread.id, text: ev.text });
        } else {
          if (ev.event.kind === "assistant") wrote = true;
          // In "Ask first" the answer is already recorded; Claude lists refusals again at the end.
          if (ev.event.kind === "permission" && ev.event.toolId && answered.has(ev.event.toolId)) continue;
          if (ev.event.kind === "turn_end") {
            end = ev.event;
            continue;
          }
          this.record(thread.id, ev.event);
        }
      }
    } catch (err) {
      if (!end) {
        const error = controller.signal.aborted
          ? "Stopped"
          : err instanceof Error
            ? err.message
            : String(err);
        end = { kind: "turn_end", ok: false, error };
      }
    } finally {
      end ??= { kind: "turn_end", ok: false, error: "Turn ended without a result" };
      this.running.delete(thread.id);
      const flow = db.getThread(thread.id)?.flow;
      if (flow?.stage === "research" && end.ok && wrote) db.updateThread(thread.id, { flow: { ...flow, stage: "review" } });
      else if (flow?.stage === "execute") db.updateThread(thread.id, { flow: { ...flow, stage: "done" } });
      else db.updateThread(thread.id, {});
      this.record(thread.id, end);
      this.broadcast({ t: "thread", thread: this.getThread(thread.id) });
    }
  }
}
