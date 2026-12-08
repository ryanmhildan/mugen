import { test } from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import * as db from "../src/db.ts";

// test/setup.ts points MUGEN_HOME at an empty temp folder.
test("tests never open the user's own database", () => {
  assert.ok(db.DATA_DIR.startsWith(tmpdir()), db.DATA_DIR);
});

const now = new Date().toISOString();
const thread = (id: string, extra: Partial<Parameters<typeof db.insertThread>[0]> = {}) =>
  db.insertThread({
    id,
    title: id,
    provider: "claude",
    model: "claude-opus-5-5",
    effort: "medium",
    cwd: "D:\\work",
    permissionMode: "acceptEdits",
    providerSessionId: null,
    flow: null,
    importedFrom: null,
    archivedAt: null,
    createdAt: now,
    updatedAt: now,
    ...extra,
  });

test("a thread keeps every session it held, across a provider switch", () => {
  thread("imported", { providerSessionId: "orig", importedFrom: "orig" });
  db.updateThread("imported", { providerSessionId: "fork" });
  db.updateThread("imported", { provider: "antigravity", providerSessionId: null });
  db.updateThread("imported", { providerSessionId: "gemini" });

  const sessions = db.threadsBySession();
  for (const id of ["orig", "fork", "gemini"]) assert.equal(sessions.get(id), "imported", id);
  assert.equal(db.getThread("imported")?.providerSessionId, "gemini");
});

test("deleting a thread lets its sessions be imported again", () => {
  thread("gone", { providerSessionId: "s1" });
  db.appendEvent("gone", { kind: "user", text: "hi" });
  db.deleteThread("gone");
  assert.equal(db.threadsBySession().has("s1"), false);
  assert.equal(db.listEvents("gone").length, 0);
});

test("events keep their order, and archiving does not move a thread", () => {
  thread("t", {});
  db.appendEvent("t", { kind: "user", text: "one" });
  db.appendEvent("t", { kind: "assistant", text: "two" });
  assert.deepEqual(
    db.listEvents("t").map((e) => [e.seq, e.event.kind]),
    [
      [1, "user"],
      [2, "assistant"],
    ],
  );
  const before = db.getThread("t")!.updatedAt;
  db.setArchived("t", now);
  assert.equal(db.getThread("t")!.archivedAt, now);
  assert.equal(db.getThread("t")!.updatedAt, before);
});

test("settings fall back to defaults and merge what was saved", () => {
  assert.deepEqual(db.readSetting("x", { a: 1, b: 2 }), { a: 1, b: 2 });
  db.writeSetting("x", { b: 3 });
  assert.deepEqual(db.readSetting("x", { a: 1, b: 2 }), { a: 1, b: 3 });
});
