import type { Effort, PermissionMode, PermissionRequest, ThreadEvent } from "@mugen/contracts";
import type { TurnImage } from "../attachments.ts";

/** What an adapter asks the user; the orchestrator adds the id and time. */
export type PermissionAsk = Omit<PermissionRequest, "id" | "askedAt">;

export interface TurnInput {
  text: string;
  /** Images sent with this message. */
  images?: TurnImage[];
  cwd: string;
  model: string;
  effort: Effort;
  permissionMode: PermissionMode;
  /** Provider session to continue, if the thread already has one. */
  resumeSessionId: string | null;
  /** Continue the resumed session as a new one, leaving the original as it was. */
  forkSession?: boolean;
  signal: AbortSignal;
  /**
   * For "Ask first": waits for the user's answer. True allows the action.
   * The orchestrator records the answer as a permission event.
   */
  askPermission: (ask: PermissionAsk) => Promise<boolean>;
}

/** What an adapter reports while a turn runs. The orchestrator persists and broadcasts it. */
export type AdapterEvent =
  | { type: "session"; sessionId: string }
  | { type: "delta"; text: string }
  | { type: "event"; event: ThreadEvent };

/**
 * One provider behind a common shape. Each adapter turns its own protocol
 * (Agent SDK messages, ACP JSON-RPC, ...) into AdapterEvents.
 */
export interface ProviderAdapter {
  id: string;
  runTurn(input: TurnInput): AsyncIterable<AdapterEvent>;
}
