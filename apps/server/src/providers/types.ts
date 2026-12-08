import type { Effort, PermissionMode, ThreadEvent } from "@mugen/contracts";

export interface TurnInput {
  text: string;
  cwd: string;
  model: string;
  effort: Effort;
  permissionMode: PermissionMode;
  /** Provider session to continue, if the thread already has one. */
  resumeSessionId: string | null;
  /** Continue the resumed session as a new one, leaving the original as it was. */
  forkSession?: boolean;
  signal: AbortSignal;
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
