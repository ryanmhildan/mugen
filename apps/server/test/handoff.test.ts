import { test } from "node:test";
import assert from "node:assert/strict";
import type { StoredEvent, ThreadEvent } from "@mugen/contracts";
import { executePrompt, transcriptContext, withContext } from "../src/handoff.ts";

const at = "2026-12-08T10:00:00.000Z";
const history = (...events: ThreadEvent[]): StoredEvent[] => events.map((event, i) => ({ seq: i + 1, at, event }));

test("an empty history gives no context", () => {
  assert.equal(transcriptContext([]), null);
  assert.equal(transcriptContext(history({ kind: "turn_end", ok: true })), null);
});

test("messages, tool calls with diffs and permissions become readable text", () => {
  const text = transcriptContext(
    history(
      { kind: "user", text: "Add a line to hello.txt" },
      {
        kind: "tool_call",
        toolId: "t1",
        name: "Edit",
        input: {},
        tool: "edit",
        title: "Edit hello.txt",
        diffs: [{ path: "hello.txt", oldText: "hi", newText: "hi\nthere" }],
      },
      { kind: "tool_result", toolId: "t1", output: "ok", isError: false },
      { kind: "permission", toolId: "t2", title: "rm -rf build", outcome: "denied" },
      { kind: "assistant", text: "Done.", model: "claude-opus-5-5" },
      { kind: "turn_end", ok: true },
    ),
  )!;
  assert.match(text, /## User\nAdd a line to hello.txt/);
  assert.match(text, /### Tool: Edit hello.txt/);
  assert.match(text, /Change in hello.txt:\n--- before\nhi\n\+\+\+ after\nhi\nthere/);
  assert.match(text, /### Permission denied: rm -rf build/);
  assert.match(text, /## Assistant \(Claude Opus 5.5\)\nDone./);
});

test("a failed turn and a handoff are named", () => {
  const text = transcriptContext(
    history(
      { kind: "user", text: "go" },
      { kind: "turn_end", ok: false, error: "rate limited" },
      { kind: "handoff", fromModel: "gemini-4-neon", toModel: "claude-sonnet-5-5", reason: "switch" },
      { kind: "assistant", text: "on it" },
    ),
  )!;
  assert.match(text, /\(turn ended: rate limited\)/);
  assert.match(text, /## Handed over from Gemini 4 Neon to Claude Sonnet 5.5/);
  // After a handoff, assistant text without a model is credited to the new model.
  assert.match(text, /## Assistant \(Claude Sonnet 5.5\)\non it/);
});

test("a long history keeps the first message and the most recent ones", () => {
  const long = "x".repeat(5_000);
  const events: ThreadEvent[] = [{ kind: "user", text: "THE TASK" }];
  for (let i = 0; i < 40; i++) events.push({ kind: "assistant", text: `reply ${i} ${long}` });
  const text = transcriptContext(history(...events))!;

  assert.ok(text.length <= 61_000, `context is ${text.length} characters`);
  assert.ok(text.startsWith("## User\nTHE TASK"));
  assert.match(text, /\[… \d+ earlier entries left out\]/);
  assert.match(text, /reply 39 /);
  assert.doesNotMatch(text, /reply 0 /);
});

test("the context wraps the prompt, and review notes reach the execute prompt", () => {
  const wrapped = withContext("CONTEXT", "PROMPT");
  assert.ok(wrapped.indexOf("CONTEXT") < wrapped.indexOf("</previous_conversation>"));
  assert.ok(wrapped.endsWith("PROMPT"));
  assert.match(executePrompt("  use tabs  "), /Notes from the user's review:\nuse tabs$/);
  assert.doesNotMatch(executePrompt("   "), /Notes/);
});

test("a slash command stays at the start, with the transcript after it", () => {
  const wrapped = withContext("CONTEXT", "/review src/app.ts");
  assert.ok(wrapped.startsWith("/review src/app.ts\n\n<previous_conversation>"));
  assert.ok(wrapped.endsWith("</previous_conversation>"));
  // A path is not a command.
  assert.ok(withContext("CONTEXT", "/etc/hosts is wrong").endsWith("/etc/hosts is wrong"));
});
