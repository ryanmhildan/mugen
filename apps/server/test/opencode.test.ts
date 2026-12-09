import { test } from "node:test";
import assert from "node:assert/strict";
import { effortFor, findModel, modelLabel, setProviderModels } from "@mugen/contracts";
import { openCodeConfig, openCodePermissions, parseOpenCodeModels } from "../src/providers/opencode.ts";
import { describeAcpTool, mergeToolCall, newFileDiff } from "../src/providers/acp-agent.ts";

test("OpenCode's model list becomes Mugen models, ids only", () => {
  const models = parseOpenCodeModels("opencode/big-pickle\r\n9router/11\n\nINFO something else\ngroq/llama-4-scout-17b\n");
  assert.deepEqual(
    models.map((m) => [m.id, m.label]),
    [
      ["opencode:opencode/big-pickle", "Big Pickle"],
      ["opencode:9router/11", "11 (9router)"],
      ["opencode:groq/llama-4-scout-17b", "Llama 4 Scout 17b (groq)"],
    ],
  );
  assert.ok(models.every((m) => m.provider === "opencode" && m.efforts.length === 0));
});

test("a model OpenCode reported is found, and one it hasn't listed yet still has a provider", () => {
  setProviderModels("opencode", parseOpenCodeModels("opencode/big-pickle"));
  assert.equal(findModel("opencode:opencode/big-pickle")?.label, "Big Pickle");
  assert.equal(findModel("opencode:openrouter/some-model")?.provider, "opencode");
  assert.equal(findModel("nope"), undefined);
  // No effort levels: the one asked for is kept as it is.
  assert.equal(effortFor("opencode:opencode/big-pickle", "high"), "high");
  assert.equal(modelLabel("anthropic/claude-sonnet-5-5"), "Claude Sonnet 5 5 (anthropic)");
  setProviderModels("opencode", []);
});

test("access levels become OpenCode permission rules, on the agents too", () => {
  assert.deepEqual(openCodePermissions("default"), { edit: "ask", bash: "ask", webfetch: "ask" });
  assert.equal(openCodePermissions("plan").edit, "deny");
  assert.equal(openCodePermissions("acceptEdits").bash, "ask");
  assert.equal(openCodePermissions("bypassPermissions").bash, "allow");
  const config = JSON.parse(openCodeConfig("acceptEdits"));
  assert.deepEqual(config.agent.build.permission, config.permission);
});

test("an OpenCode shell call shows its command", () => {
  const call = describeAcpTool({ toolCallId: "t1", kind: "execute", title: "bash", rawInput: { command: "npm test" } });
  assert.equal(call.command, "npm test");
  assert.equal(call.title, "npm test");
});

test("a turn with no output tokens counts as silent; one without usage does not", async () => {
  const { silentTurn } = await import("../src/providers/acp-agent.ts");
  assert.equal(silentTurn({ stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 } }), true);
  assert.equal(silentTurn({ stopReason: "end_turn", usage: { outputTokens: 12 } }), false);
  assert.equal(silentTurn({ stopReason: "end_turn" }), false);
});

test("an OpenCode call opened empty takes its path and input from the next update", () => {
  const opened = mergeToolCall(undefined, { toolCallId: "c1", title: "write", kind: "edit", status: "pending", locations: [], rawInput: {} });
  const running = mergeToolCall(opened, {
    toolCallId: "c1",
    status: "in_progress",
    kind: "edit",
    title: "write",
    locations: [{ path: "C:\work\oc.txt" }],
    rawInput: { filePath: "C:\work\oc.txt", content: "hi" },
  });
  const done = { toolCallId: "c1", status: "completed", title: "work\oc.txt", rawOutput: { output: "Wrote file successfully.", metadata: { exists: false } } };
  const merged = mergeToolCall(running, done);
  assert.deepEqual(merged.locations, [{ path: "C:\work\oc.txt" }], "an update without locations keeps them");
  assert.equal(merged.rawInput.content, "hi");
  const call = describeAcpTool(running);
  assert.equal(call.title, "Edit C:\work\oc.txt");
  assert.deepEqual(newFileDiff(merged, done), [{ path: "C:\work\oc.txt", oldText: null, newText: "hi" }]);
  // Overwriting a file that was there: the old text is unknown, so no diff.
  assert.equal(newFileDiff(merged, { ...done, rawOutput: { metadata: { exists: true } } }), undefined);
});

test("a permission request's input adds to what the call already had", () => {
  const running = mergeToolCall(undefined, { toolCallId: "c2", status: "in_progress", kind: "execute", rawInput: { command: "dir", cwd: "C:/work" } });
  const asked = mergeToolCall(running, { toolCallId: "c2", status: "pending", kind: "execute", locations: [], rawInput: { command: "dir" } });
  assert.deepEqual(asked.rawInput, { command: "dir", cwd: "C:/work" });
  assert.equal(describeAcpTool(asked).command, "dir");
});
