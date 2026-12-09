import { test } from "node:test";
import assert from "node:assert/strict";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { mapMessage } from "../src/providers/claude.ts";

test("a compaction becomes a compacted event", () => {
  const boundary = {
    type: "system",
    subtype: "compact_boundary",
    compact_metadata: { trigger: "manual", pre_tokens: 8460 },
  } as unknown as SDKMessage;
  assert.deepEqual([...mapMessage(boundary)], [
    { type: "event", event: { kind: "compacted", trigger: "manual", tokensBefore: 8460 } },
  ]);
  const auto = { type: "system", subtype: "compact_boundary", compact_metadata: { trigger: "auto", pre_tokens: 0 } } as unknown as SDKMessage;
  assert.deepEqual([...mapMessage(auto)], [{ type: "event", event: { kind: "compacted", trigger: "auto" } }]);
});
