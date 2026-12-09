import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import type { PermissionMode } from "@mugen/contracts";
import { ACP_CLI_AGENTS, acpCliAdapter, checkAcpAgent, modelsFromOffer, type AcpCliAgent } from "../src/providers/acp-agents.ts";
import { pickMode, sessionModels, sessionModes } from "../src/providers/acp-agent.ts";
import type { AdapterEvent, PermissionAsk } from "../src/providers/types.ts";

// Grok's entry, run against a fake ACP agent instead of the real CLI.
const fake: AcpCliAgent = {
  ...ACP_CLI_AGENTS.find((a) => a.id === "grok")!,
  cli: process.execPath,
  pathEnv: "MUGEN_FAKE_AGENT_PATH",
  versionArgs: ["--version"],
  acpArgs: [fileURLToPath(new URL("./fixtures/fake-acp-agent.mjs", import.meta.url))],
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
  assert.match(reply, /verdicts=edit:yes,execute:no/);
  const permissions = events.flatMap((e) => (e.type === "event" && e.event.kind === "permission" ? [e.event.outcome] : []));
  assert.deepEqual(permissions, ["allowed", "denied"]);
});

test("plan switches to the agent's plan mode and refuses everything", async () => {
  const { reply } = await turn("plan");
  assert.match(reply, /mode:plan/);
  assert.match(reply, /verdicts=edit:no,execute:no/);
});

test("Ask first shows each call, with its path or command, before asking", async () => {
  const { asked, reply, events } = await turn("default", { ask: (a) => a.tool === "edit" });
  assert.deepEqual(
    asked.map((a) => [a.tool, a.title, a.command ?? null]),
    [
      ["edit", "Edit /work/a.txt", null],
      ["execute", "rm -rf build", "rm -rf build"],
    ],
  );
  assert.match(reply, /verdicts=edit:yes,execute:no/);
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
