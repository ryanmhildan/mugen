import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ServerMessage } from "@mugen/contracts";
import { Orchestrator } from "../src/orchestrator.ts";
import { claudeAdapter } from "../src/providers/claude.ts";

test("a client can send the next message as soon as it sees turn_end", { timeout: 5000 }, async () => {
  // No agent: the adapter answers at once.
  claudeAdapter.runTurn = async function* () {
    yield { type: "event", event: { kind: "assistant", text: "OK" } };
    yield { type: "event", event: { kind: "turn_end", ok: true } };
  };
  const cwd = mkdtempSync(join(tmpdir(), "mugen-orch-"));
  const ends: string[] = [];
  let orch: Orchestrator;
  let done: () => void;
  let fail: (e: unknown) => void;
  const finished = new Promise<void>((resolve, reject) => ((done = resolve), (fail = reject)));
  orch = new Orchestrator((m: ServerMessage) => {
    if (m.t !== "event" || m.event.event.kind !== "turn_end") return;
    ends.push(m.threadId);
    try {
      if (ends.length === 1) orch.sendTurn(m.threadId, "second");
      else done();
    } catch (e) {
      fail(e);
    }
  });
  const thread = await orch.createThread({ cwd, model: "claude-haiku-5-5", effort: "low", permissionMode: "default" });
  orch.sendTurn(thread.id, "first");
  await finished;
  assert.equal(ends.length, 2);
});
