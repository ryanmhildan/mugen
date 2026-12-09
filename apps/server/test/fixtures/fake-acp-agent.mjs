// A small ACP agent for tests: offers two modes and two models, records the
// calls it gets and, on a prompt, asks to edit a file and to run a command.
import { createInterface } from "node:readline";

const calls = [];
let nextId = 1000;
const waiting = new Map();
const send = (msg) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\n");
const update = (sessionId, u) => send({ method: "session/update", params: { sessionId, update: u } });
const ask = (method, params) =>
  new Promise((resolve) => {
    const id = nextId++;
    waiting.set(id, resolve);
    send({ id, method, params });
  });

const session = {
  sessionId: "fake-1",
  modes: { currentModeId: "default", availableModes: [{ id: "default", name: "Default" }, { id: "plan", name: "Plan" }] },
  models: { currentModelId: "m1", availableModels: [{ modelId: "m1", name: "Model One" }, { modelId: "m2", name: "Model Two" }] },
};

async function prompt(sessionId) {
  const verdicts = [];
  for (const [id, kind, rawInput] of [
    ["t1", "edit", { filePath: "/work/a.txt", content: "hi" }],
    ["t2", "execute", { command: "rm -rf build" }],
  ]) {
    update(sessionId, { sessionUpdate: "tool_call", toolCallId: id, title: kind, kind, status: "pending", locations: [], rawInput: {} });
    const locations = kind === "edit" ? [{ path: rawInput.filePath }] : [];
    update(sessionId, { sessionUpdate: "tool_call_update", toolCallId: id, kind, status: "in_progress", locations, rawInput });
    const answer = await ask("session/request_permission", {
      sessionId,
      toolCall: { toolCallId: id, kind, status: "pending", locations, rawInput },
      options: [
        { optionId: "yes", kind: "allow_once", name: "Allow" },
        { optionId: "no", kind: "reject_once", name: "Reject" },
      ],
    });
    const allowed = answer?.outcome?.optionId === "yes";
    verdicts.push(`${kind}:${allowed ? "yes" : "no"}`);
    update(sessionId, { sessionUpdate: "tool_call_update", toolCallId: id, status: allowed ? "completed" : "failed", rawOutput: { output: allowed ? "done" : "rejected" } });
  }
  // Like Kiro: once more, for the turn's changes as a whole.
  if (verdicts.includes("edit:yes")) {
    const answer = await ask("session/request_permission", {
      sessionId,
      toolCall: { toolCallId: "turn_approval_1", status: "pending", title: "Review changes" },
      options: [
        { optionId: "accept", kind: "allow_once", name: "Accept changes" },
        { optionId: "reject", kind: "reject_once", name: "Reject changes" },
      ],
    });
    verdicts.push(`keep:${answer?.outcome?.optionId === "accept" ? "yes" : "no"}`);
  }
  update(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: `calls=${calls.join(",")} verdicts=${verdicts.join(",")}` } });
  return { stopReason: "end_turn", usage: { outputTokens: 7 } };
}

createInterface({ input: process.stdin }).on("line", async (line) => {
  const msg = JSON.parse(line);
  if (!msg.method) {
    waiting.get(msg.id)?.(msg.result);
    waiting.delete(msg.id);
    return;
  }
  const p = msg.params ?? {};
  calls.push(
    msg.method === "session/set_mode" ? `mode:${p.modeId}` : msg.method === "session/set_model" ? `model:${p.modelId}` : msg.method === "authenticate" ? `auth:${p.methodId}` : msg.method,
  );
  let result = {};
  if (msg.method === "initialize") {
    result = { protocolVersion: 1, agentCapabilities: { loadSession: true }, authMethods: [{ id: "cached_token", name: "Cached" }] };
  } else if (msg.method === "session/new") {
    result = session;
    if (process.env.FAKE_LATE_MODELS) {
      // Like Kiro right after it starts: config options, the models a moment later.
      const mode = { id: "mode", category: "mode", currentValue: "default", options: [{ value: "default", name: "Default" }] };
      const model = { id: "model", category: "model", currentValue: "m1", options: [{ value: "m1", name: "m1" }, { value: "big-model-2", name: "big-model-2" }] };
      result = { sessionId: "fake-1", configOptions: [mode] };
      setTimeout(() => update("fake-1", { sessionUpdate: "config_option_update", configOptions: [mode, model] }), 200);
    }
  } else if (msg.method === "session/load") {
    // A load replays the conversation so far.
    update(p.sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "OLD REPLY" } });
  } else if (msg.method === "session/prompt") {
    result = await prompt(p.sessionId);
  }
  send({ id: msg.id, result });
});
