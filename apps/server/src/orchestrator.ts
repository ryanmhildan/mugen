import { randomUUID } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import {
  findModel,
  type Effort,
  type PermissionMode,
  type ProviderId,
  type ServerMessage,
  type StoredEvent,
  type Thread,
} from "@mugen/contracts";
import * as db from "./db.ts";
import { antigravityAdapter } from "./providers/antigravity.ts";
import { claudeAdapter } from "./providers/claude.ts";
import { getProviderSettings } from "./providers/settings.ts";
import type { ProviderAdapter } from "./providers/types.ts";

const adapters: Record<ProviderId, ProviderAdapter> = {
  claude: claudeAdapter,
  antigravity: antigravityAdapter,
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

  constructor(private broadcast: Broadcast) {}

  private withState(t: db.ThreadRecord): Thread {
    return { ...t, running: this.running.has(t.id) };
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

  createThread(input: {
    cwd: string;
    model: string;
    effort: Effort;
    permissionMode: PermissionMode;
  }): Thread {
    const cwd = input.cwd.trim();
    if (!cwd || !existsSync(cwd) || !statSync(cwd).isDirectory()) {
      throw new Error(`Folder not found: ${cwd || "(empty)"}`);
    }
    const model = requireModel(input.model);
    requireEnabled(model.provider);
    const now = new Date().toISOString();
    const record: db.ThreadRecord = {
      id: randomUUID(),
      title: "New thread",
      provider: model.provider,
      model: input.model,
      effort: input.effort,
      cwd,
      permissionMode: input.permissionMode,
      providerSessionId: null,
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
    // A provider session can't be continued by another provider. Handing a
    // thread over to a different provider comes in stage 4.
    if (model && requireModel(model).provider !== thread.provider) {
      throw new Error("This thread runs on another provider. Start a new thread to use this model.");
    }
    db.updateThread(id, { model, effort, permissionMode, title });
    this.broadcast({ t: "thread", thread: this.getThread(id) });
  }

  deleteThread(id: string): void {
    this.running.get(id)?.abort();
    db.deleteThread(id);
    this.broadcast({ t: "thread.deleted", threadId: id });
  }

  interrupt(id: string): void {
    this.running.get(id)?.abort();
  }

  private record(threadId: string, event: StoredEvent["event"]): void {
    this.broadcast({ t: "event", threadId, event: db.appendEvent(threadId, event) });
  }

  /** Starts a turn in the background. Progress reaches clients as broadcasts. */
  sendTurn(threadId: string, text: string): void {
    const thread = this.getThread(threadId);
    if (thread.running) throw new Error("This thread is already working. Stop it first.");
    const prompt = text.trim();
    if (!prompt) return;

    requireEnabled(thread.provider);
    const adapter = adapters[thread.provider];
    if (!adapter) throw new Error(`No adapter for provider ${thread.provider}`);

    if (thread.title === "New thread") {
      db.updateThread(threadId, { title: prompt.replace(/\s+/g, " ").slice(0, 60) });
    }
    this.record(threadId, { kind: "user", text: prompt });

    const controller = new AbortController();
    this.running.set(threadId, controller);
    this.broadcast({ t: "thread", thread: this.getThread(threadId) });

    void this.runTurn(adapter, thread, prompt, controller);
  }

  private async runTurn(
    adapter: ProviderAdapter,
    thread: Thread,
    prompt: string,
    controller: AbortController,
  ): Promise<void> {
    let ended = false;
    try {
      for await (const ev of adapter.runTurn({
        text: prompt,
        cwd: thread.cwd,
        model: thread.model,
        effort: thread.effort,
        permissionMode: thread.permissionMode,
        resumeSessionId: thread.providerSessionId,
        signal: controller.signal,
      })) {
        if (ev.type === "session") {
          if (ev.sessionId !== thread.providerSessionId) {
            db.updateThread(thread.id, { providerSessionId: ev.sessionId });
            thread.providerSessionId = ev.sessionId;
          }
        } else if (ev.type === "delta") {
          this.broadcast({ t: "delta", threadId: thread.id, text: ev.text });
        } else {
          if (ev.event.kind === "turn_end") ended = true;
          this.record(thread.id, ev.event);
        }
      }
    } catch (err) {
      if (!ended) {
        const error = controller.signal.aborted
          ? "Stopped"
          : err instanceof Error
            ? err.message
            : String(err);
        this.record(thread.id, { kind: "turn_end", ok: false, error });
        ended = true;
      }
    } finally {
      if (!ended) this.record(thread.id, { kind: "turn_end", ok: false, error: "Turn ended without a result" });
      this.running.delete(thread.id);
      db.updateThread(thread.id, {});
      this.broadcast({ t: "thread", thread: this.getThread(thread.id) });
    }
  }
}
