import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The importer reads CLAUDE_CONFIG_DIR when it loads, so set it first.
const config = mkdtempSync(join(tmpdir(), "mugen-claude-"));
process.env.CLAUDE_CONFIG_DIR = config;
const { listClaudeSessions, readClaudeSession, userText } = await import("../src/importer.ts");

const ID = "11111111-2222-4333-8444-555555555555";
const OTHER = "99999999-2222-4333-8444-555555555555";

const line = (o: object) => JSON.stringify(o);
const session = [
  line({ type: "user", cwd: "D:\\work\\old", timestamp: "2026-12-01T10:00:00Z", message: { content: "<system-reminder>ignore me</system-reminder>Fix the login bug" } }),
  line({
    type: "assistant",
    timestamp: "2026-12-01T10:00:05Z",
    message: {
      model: "claude-opus-5-5-20261101",
      content: [
        { type: "text", text: "Looking at it." },
        { type: "tool_use", id: "tu1", name: "Edit", input: { file_path: "login.ts", old_string: "a", new_string: "b" } },
      ],
    },
  }),
  line({ type: "user", timestamp: "2026-12-01T10:00:06Z", message: { content: [{ type: "tool_result", tool_use_id: "tu1", content: "edited" }] } }),
  line({ type: "assistant", isSidechain: true, message: { content: [{ type: "text", text: "subagent chatter" }] } }),
  line({ type: "user", isMeta: true, message: { content: "meta line" } }),
  line({ type: "user", cwd: "D:\\work\\new", timestamp: "2026-12-01T10:01:00Z", message: { content: "<command-name>/review</command-name><command-args>login.ts</command-args>" } }),
  line({ type: "assistant", timestamp: "2026-12-01T10:01:05Z", message: { model: "claude-opus-5-5", content: [{ type: "text", text: "Looks good." }] } }),
  line({ type: "ai-title", aiTitle: "Fix the login bug in the auth flow" }),
  "{ a line cut off in the middle",
].join("\n");

const folder = join(config, "projects", "D--work");
mkdirSync(folder, { recursive: true });
writeFileSync(join(folder, `${ID}.jsonl`), session);
// A session with nothing anyone typed is not listed.
writeFileSync(join(folder, `${OTHER}.jsonl`), line({ type: "user", isMeta: true, cwd: "D:\\x", message: { content: "x" } }));
writeFileSync(join(folder, "not-a-session.jsonl"), session);

test("typed text is kept, reminders, automated and meta lines are not", () => {
  assert.equal(userText({ type: "user", message: { content: "<system-reminder>x</system-reminder> hello " } }), "hello");
  assert.equal(userText({ type: "user", isMeta: true, message: { content: "hello" } }), null);
  assert.equal(userText({ type: "user", message: { content: "<task-notification>done</task-notification>" } }), null);
  assert.equal(userText({ type: "user", origin: { kind: "task" }, message: { content: "hi" } }), null);
  assert.equal(userText({ type: "user", message: { content: [{ type: "text", text: "look" }, { type: "image" }] } }), "look\n[image]");
  assert.equal(
    userText({ type: "user", message: { content: "<command-name>/model</command-name><command-args>opus</command-args>" } }),
    "/model opus",
  );
});

test("the list has real sessions only, with their latest folder and title", () => {
  const sessions = listClaudeSessions(new Map([[ID, "thread-1"]]));
  assert.equal(sessions.length, 1);
  const [s] = sessions;
  assert.equal(s.id, ID);
  assert.equal(s.cwd, "D:\\work\\new");
  assert.equal(s.title, "Fix the login bug in the auth flow");
  assert.equal(s.threadId, "thread-1");
});

test("a session becomes events: messages, tool calls, results and turn ends", () => {
  const imported = readClaudeSession(ID);
  assert.equal(imported.cwd, "D:\\work\\new");
  assert.equal(imported.model, "claude-opus-5-5");
  assert.equal(imported.createdAt, "2026-12-01T10:00:00Z");

  const kinds = imported.events.map((e) => e.event.kind);
  assert.deepEqual(kinds, ["user", "assistant", "tool_call", "tool_result", "turn_end", "user", "assistant", "turn_end"]);

  const [first, , call, result, , second] = imported.events.map((e) => e.event);
  assert.deepEqual(first, { kind: "user", text: "Fix the login bug" });
  assert.equal(second.kind === "user" && second.text, "/review login.ts");
  assert.ok(call.kind === "tool_call");
  assert.equal(call.tool, "edit");
  assert.deepEqual(call.diffs, [{ path: "login.ts", oldText: "a", newText: "b" }]);
  assert.ok(result.kind === "tool_result");
  assert.equal(result.output, "edited");
  assert.ok(!JSON.stringify(imported.events).includes("subagent chatter"));
});

test("unknown or malformed ids are refused", () => {
  assert.throws(() => readClaudeSession("../../etc/passwd"), /Not a Claude Code session id/);
  assert.throws(() => readClaudeSession("aaaaaaaa-2222-4333-8444-555555555555"), /not found/);
  assert.throws(() => readClaudeSession(OTHER), /no conversation/);
});
