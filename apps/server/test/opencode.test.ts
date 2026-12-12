import { test } from "node:test";
import assert from "node:assert/strict";
import { closestEffort, effortFor, effortsAmong, findModel, modelLabel, setProviderModels } from "@mugen/contracts";
import { openCodeConfig, openCodePermissions, parseOpenCodeModels, thoughtOption, variantFor } from "../src/providers/opencode.ts";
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

// What OpenCode 1.19.6 answered to session/set_config_option for a model with variants.
const WITH_VARIANTS = [
  { id: "model", name: "Model", category: "model", type: "select", currentValue: "opencode/deepseek-v4.1-flash-free", options: [{ value: "opencode/deepseek-v4.1-flash-free", name: "DeepSeek" }] },
  {
    id: "effort",
    name: "Effort",
    category: "thought_level",
    type: "select",
    currentValue: "low",
    options: [
      { value: "low", name: "Low" },
      { value: "high", name: "High" },
      { value: "max", name: "Max" },
      { value: "default", name: "Default" },
    ],
  },
  { id: "mode", name: "Session Mode", category: "mode", type: "select", currentValue: "build", options: [{ value: "build" }, { value: "plan" }] },
];

test("thoughtOption finds OpenCode's reasoning option and its values", () => {
  assert.deepEqual(thoughtOption(WITH_VARIANTS), { id: "effort", currentValue: "low", values: ["low", "high", "max", "default"] });
  assert.equal(thoughtOption(WITH_VARIANTS.filter((o) => o.id !== "effort")), null);
  assert.equal(thoughtOption(undefined), null);
  // Grouped options, as ACP allows.
  const grouped = [{ id: "effort", category: "thought_level", options: [{ group: "a", options: [{ value: "minimal" }, { value: "medium" }] }] }];
  assert.deepEqual(thoughtOption(grouped)?.values, ["minimal", "medium"]);
});

test("variantFor picks the closest of the model's own levels, and nothing for names Mugen doesn't have", () => {
  assert.deepEqual(variantFor(WITH_VARIANTS, "high"), { id: "effort", value: "high" });
  assert.deepEqual(variantFor(WITH_VARIANTS, "medium"), { id: "effort", value: "low" });
  assert.deepEqual(variantFor(WITH_VARIANTS, "xhigh"), { id: "effort", value: "high" });
  assert.equal(variantFor([{ id: "effort", category: "thought_level", options: [{ value: "default" }, { value: "fast" }] }], "high"), null);
  assert.equal(variantFor([], "high"), null);
});

test("effortsAmong keeps Mugen's levels in order, closestEffort never goes above the one asked for", () => {
  assert.deepEqual(effortsAmong(["max", "none", "minimal", "low", "default", "xhigh"]), ["low", "xhigh", "max"]);
  assert.equal(closestEffort(["low", "high", "max"], "medium"), "low");
  assert.equal(closestEffort(["high", "max"], "low"), "high");
  assert.equal(closestEffort([], "xhigh"), "xhigh");
});
