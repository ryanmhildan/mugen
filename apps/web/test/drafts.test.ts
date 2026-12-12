import assert from "node:assert/strict";
import { test } from "node:test";
import { draftPaths, eolOf, getDraft, sameText, setDraft, withEol } from "../src/app/drafts.ts";

test("drafts are kept per folder and file until dropped", () => {
  const draft = { doc: "a\nb", base: "a\r\n", version: "v1" };
  setDraft("C:\\one", "src/a.ts", draft);
  setDraft("C:\\one", "README.md", { ...draft, doc: "x" });
  setDraft("C:\\two", "src/a.ts", { ...draft, doc: "other folder" });
  assert.deepEqual(getDraft("C:\\one", "src/a.ts"), draft);
  assert.deepEqual(draftPaths("C:\\one").sort(), ["README.md", "src/a.ts"]);
  assert.deepEqual(draftPaths("C:\\two"), ["src/a.ts"]);
  // A folder whose name starts like another's is its own.
  assert.deepEqual(draftPaths("C:\\on"), []);
  setDraft("C:\\one", "src/a.ts", null);
  assert.equal(getDraft("C:\\one", "src/a.ts"), undefined);
  assert.deepEqual(draftPaths("C:\\one"), ["README.md"]);
});

test("saved text keeps the file's own line endings", () => {
  assert.equal(eolOf("a\r\nb\r\n"), "\r\n");
  assert.equal(eolOf("a\nb\n"), "\n");
  assert.equal(eolOf("one line"), "\n");
  // The editor joins lines with \n.
  assert.equal(withEol("a\nb\n", "\r\n"), "a\r\nb\r\n");
  assert.equal(withEol("a\nb\n", "\n"), "a\nb\n");
  assert.ok(sameText("a\nb\n", "a\r\nb\r\n"));
  assert.ok(!sameText("a\nb", "a\r\nb\r\n"));
});
