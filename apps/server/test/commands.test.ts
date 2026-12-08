import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { agentCommands, frontMatter } from "../src/commands.ts";

function put(path: string, text: string) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

test("front matter gives its fields and the text after it", () => {
  const { fields, body } = frontMatter('---\r\ndescription: "Review the diff"\r\nargument-hint: [pr]\r\n---\r\nDo it.\r\n');
  assert.deepEqual(fields, { description: "Review the diff", "argument-hint": "[pr]" });
  assert.equal(body, "Do it.\r\n");
  assert.deepEqual(frontMatter("No front matter"), { fields: {}, body: "No front matter" });
});

test("commands and skills come from the project, then the user's config", () => {
  const cwd = mkdtempSync(join(tmpdir(), "mugen-cmd-"));
  const user = process.env.CLAUDE_CONFIG_DIR!;
  put(join(cwd, ".claude/commands/review.md"), "---\ndescription: Review the changes\nargument-hint: <focus>\n---\nReview $ARGUMENTS");
  put(join(cwd, ".claude/commands/git/sync.md"), "# Sync with main\n\nFetch and rebase.");
  put(join(cwd, ".claude/commands/notes.txt"), "not a command");
  put(join(cwd, ".claude/skills/release/SKILL.md"), "---\nname: release\ndescription: Cut a release\n---\n");
  put(join(cwd, ".claude/skills/hidden/SKILL.md"), "---\nname: hidden\nuser-invocable: false\n---\n");
  put(join(user, "commands/review.md"), "---\ndescription: The user's own review\n---\n");
  put(join(user, "commands/standup.md"), "Write my standup");

  assert.deepEqual(agentCommands(cwd), [
    { name: "git:sync", scope: "project", kind: "command", description: "Sync with main" },
    { name: "release", scope: "project", kind: "skill", description: "Cut a release" },
    { name: "review", scope: "project", kind: "command", description: "Review the changes", argumentHint: "<focus>" },
    { name: "standup", scope: "user", kind: "command", description: "Write my standup" },
  ]);
});

test("a folder without commands has none", () => {
  const cwd = mkdtempSync(join(tmpdir(), "mugen-cmd-"));
  assert.ok(agentCommands(cwd).every((c) => c.scope === "user"));
  assert.deepEqual(agentCommands(join(cwd, "missing")).filter((c) => c.scope === "project"), []);
});
