import { test } from "node:test";
import assert from "node:assert/strict";
import { describeClaudeTool } from "../src/providers/claude-tools.ts";
import { describeCodexItem } from "../src/providers/codex.ts";

// Every provider's tool calls end up in the same shared fields.

test("Claude Code tools map to the shared kinds", () => {
  assert.deepEqual(describeClaudeTool("Edit", { file_path: "a.ts", old_string: "x", new_string: "y" }), {
    tool: "edit",
    title: "Edit a.ts",
    paths: ["a.ts"],
    diffs: [{ path: "a.ts", oldText: "x", newText: "y" }],
  });
  assert.deepEqual(describeClaudeTool("Write", { file_path: "b.ts", content: "new" }).diffs, [
    { path: "b.ts", oldText: null, newText: "new" },
  ]);
  const bash = describeClaudeTool("Bash", { command: "npm test", description: "Run the tests" });
  assert.deepEqual(bash, { tool: "execute", title: "Run the tests", command: "npm test" });
  assert.equal(describeClaudeTool("Grep", { pattern: "TODO" }).title, "Search TODO");
  assert.equal(describeClaudeTool("mcp__github__create_issue", {}).title, "github · create_issue");
  assert.equal(describeClaudeTool("Read", null).title, "Read file");
});

test("a Codex command shows what the agent wrote, without the shell around it", () => {
  const call = describeCodexItem({
    id: "c1",
    type: "commandExecution",
    command: 'powershell.exe -Command "Get-Content hello.txt"',
    commandActions: [{ type: "read", command: "Get-Content hello.txt", path: "hello.txt" }],
  });
  assert.equal(call?.tool, "read");
  assert.equal(call?.title, "Read hello.txt");
  assert.equal(call?.command, "Get-Content hello.txt");
  assert.deepEqual(call?.paths, ["hello.txt"]);

  const run = describeCodexItem({ id: "c2", type: "commandExecution", command: "npm test", commandActions: [{ type: "unknown", command: "npm test" }] });
  assert.equal(run?.tool, "execute");
});

test("a Codex unified diff becomes before and after text, CRLF included", () => {
  const call = describeCodexItem({
    id: "f1",
    type: "fileChange",
    changes: [
      {
        path: "hello.txt",
        kind: { type: "update" },
        diff: "--- a/hello.txt\r\n+++ b/hello.txt\r\n@@ -1,3 +1,3 @@\r\n one\r\n-line three\r\n+line 3\r\n end\r\n",
      },
    ],
  });
  assert.equal(call?.title, "Edit hello.txt");
  assert.deepEqual(call?.diffs, [{ path: "hello.txt", oldText: "one\nline three\nend", newText: "one\nline 3\nend" }]);

  const created = describeCodexItem({ id: "f2", type: "fileChange", changes: [{ path: "new.txt", kind: { type: "add" }, diff: "hi\n" }] });
  assert.equal(created?.title, "Create new.txt");
  assert.deepEqual(created?.diffs, [{ path: "new.txt", oldText: null, newText: "hi\n" }]);
});

test("Codex items that are not tool calls are skipped", () => {
  assert.equal(describeCodexItem({ id: "m1", type: "agentMessage", text: "hi" }), null);
  assert.equal(describeCodexItem({ id: "w1", type: "webSearch", action: { query: "node 24" } })?.title, "Search the web: node 24");
});
