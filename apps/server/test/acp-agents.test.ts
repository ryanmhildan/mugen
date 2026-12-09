import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import type { PermissionMode } from "@mugen/contracts";
import { ACP_CLI_AGENTS, acpCliAdapter, checkAcpAgent, modelsFromOffer, type AcpCliAgent } from "../src/providers/acp-agents.ts";
import { pickMode, sessionModels, sessionModes, setSessionChoice } from "../src/providers/acp-agent.ts";
import type { AdapterEvent, PermissionAsk } from "../src/providers/types.ts";

// Grok's entry, run against a fake ACP agent instead of the real CLI.
const fake: AcpCliAgent = {
  ...ACP_CLI_AGENTS.find((a) => a.id === "grok")!,
  cli: process.execPath,
  pathEnv: "MUGEN_FAKE_AGENT_PATH",
  versionArgs: ["--version"],
  acpArgs: [fileURLToPath(new URL("./fixtures/fake-acp-agent.mjs", import.meta.url))],
  keepsChanges: ACP_CLI_AGENTS.find((a) => a.id === "kiro")!.keepsChanges,
};

async function turn(mode: PermissionMode, options: { resume?: string; ask?: (a: PermissionAsk) => boolean } = {}) {
  const asked: PermissionAsk[] = [];
  const events: AdapterEvent[] = [];
  for await (const ev of acpCliAdapter(fake).runTurn({
    text: "go",
    cwd: process.cwd(),
    model: "grok:m2",
    effort: "medium",
    permissionMode: mode,
    resumeSessionId: options.resume ?? null,
    signal: new AbortController().signal,
    askPermission: async (a) => {
      asked.push(a);
      return options.ask?.(a) ?? false;
    },
  })) {
    events.push(ev);
  }
  const reply = events.flatMap((e) => (e.type === "event" && e.event.kind === "assistant" ? [e.event.text] : [])).join("");
  return { events, asked, reply };
}

test("the check opens a session and lists the models the agent offers", async () => {
  const status = await checkAcpAgent(fake);
  assert.equal(status.installed, true);
  assert.equal(status.signedIn, true);
  assert.equal(status.plan, "2 models");
  assert.deepEqual(
    status.models.map((m) => [m.id, m.label]),
    [
      ["grok:m1", "Model One"],
      ["grok:m2", "Model Two"],
    ],
  );
});

test("Accept edits allows the edit and refuses the command, on the chosen model", async () => {
  const { reply, events } = await turn("acceptEdits");
  assert.match(reply, /auth:cached_token/);
  assert.match(reply, /model:m2/);
  assert.doesNotMatch(reply, /mode:/, "the agent is already in its default mode");
  assert.match(reply, /verdicts=edit:yes,execute:no,keep:yes/, "the turn's changes are kept without asking");
  const permissions = events.flatMap((e) => (e.type === "event" && e.event.kind === "permission" ? [e.event.outcome] : []));
  assert.deepEqual(permissions, ["allowed", "denied", "allowed"]);
});

test("plan switches to the agent's plan mode and refuses everything", async () => {
  const { reply } = await turn("plan");
  assert.match(reply, /mode:plan/);
  assert.match(reply, /verdicts=edit:no,execute:no/);
});

test("Ask first shows each call, with its path or command, before asking", async () => {
  const { asked, reply, events } = await turn("default", { ask: (a) => a.tool === "edit" });
  assert.equal(asked.length, 2, "the request to keep the changes is not asked again");
  assert.deepEqual(
    asked.map((a) => [a.tool, a.title, a.command ?? null]),
    [
      ["edit", "Edit /work/a.txt", null],
      ["execute", "rm -rf build", "rm -rf build"],
    ],
  );
  assert.match(reply, /verdicts=edit:yes,execute:no,keep:yes/);
  const calls = events.filter((e) => e.type === "event" && e.event.kind === "tool_call");
  assert.equal(calls.length, 2, "each call is shown once");
});

test("an agent without session/resume loads the session, and its replay is not shown again", async () => {
  const { reply, events } = await turn("acceptEdits", { resume: "fake-1" });
  assert.match(reply, /session\/load/);
  assert.doesNotMatch(reply, /session\/new/);
  assert.match(reply, /model:m2/, "the model is set from the models the agent offered before");
  assert.ok(!events.some((e) => e.type === "delta" && e.text.includes("OLD REPLY")));
});

test("models and modes are read from config options too", () => {
  const session = {
    configOptions: [
      { id: "mode", category: "mode", options: [{ value: "vibe", name: "Vibe" }, { value: "kiro_planner", name: "Plan" }] },
      { id: "model", category: "model", options: [{ value: "claude-sonnet", name: "Claude Sonnet" }] },
    ],
  };
  assert.deepEqual(sessionModels(session), [{ id: "claude-sonnet", name: "Claude Sonnet" }]);
  assert.equal(pickMode(sessionModes(session), "plan"), "kiro_planner");
  assert.equal(pickMode(sessionModes(session), "default", "vibe"), "vibe");
});

test("an agent that offers no models still gets one to pick", () => {
  assert.deepEqual(modelsFromOffer("muse", { sessionId: "x" }), [{ id: "muse:default", label: "Muse Code default", provider: "muse", efforts: [] }]);
});

test("an agent with config options gets set_config_option even when the option hasn't arrived", async () => {
  const sent: string[] = [];
  const conn = {
    request: async (method: string, params: any) => {
      sent.push(`${method}:${params.configId ?? params.modelId}`);
      // Kiro v3 has no session/set_model.
      if (method === "session/set_model" && params.modelId === "claude-haiku-4.5") throw new Error("Internal error");
      return {};
    },
  } as any;
  // Kiro right after it starts: modes are there, the model list is not yet.
  await setSessionChoice(conn, "s", { configOptions: [{ id: "mode", category: "mode", options: [] }] }, "model", "claude-haiku-4.5");
  assert.deepEqual(sent, ["session/set_config_option:model"]);
  sent.length = 0;
  await setSessionChoice(conn, "s", { models: { availableModels: [] } }, "model", "m1");
  assert.deepEqual(sent, ["session/set_model:m1"], "an agent with the older shape gets session/set_model");
});

test("the check waits for a model list that follows session/new", async () => {
  process.env.FAKE_LATE_MODELS = "1";
  try {
    const status = await checkAcpAgent(fake);
    assert.deepEqual(
      status.models.map((m) => [m.id, m.label]),
      [
        ["grok:m1", "M1"],
        ["grok:big-model-2", "Big Model 2"],
      ],
    );
  } finally {
    delete process.env.FAKE_LATE_MODELS;
  }
});
