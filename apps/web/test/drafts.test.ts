import assert from "node:assert/strict";
import { test } from "node:test";
import {
  draftKept,
  draftPaths,
  type DraftStorage,
  dropDrafts,
  eolOf,
  flushDrafts,
  getDraft,
  loadDrafts,
  moveDrafts,
  parseStoredDraft,
  sameText,
  setDraft,
  underPath,
  withEol,
} from "../src/app/drafts.ts";

const DAY = 24 * 60 * 60 * 1000;

/** localStorage in a Map; `room` caps the characters of one value, as a full storage would. */
function memoryStorage(seed: Record<string, string> = {}, room = Infinity) {
  const data = new Map(Object.entries(seed));
  const storage: DraftStorage = {
    get length() {
      return data.size;
    },
    key: (i) => [...data.keys()][i] ?? null,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => {
      if (v.length > room) throw new DOMException("full", "QuotaExceededError");
      data.set(k, v);
    },
    removeItem: (k) => void data.delete(k),
  };
  return { storage, data };
}

const stored = (doc: string, at: number) => JSON.stringify({ doc, base: "base", version: "v1", at });

test("drafts are kept per folder and file until dropped", () => {
  loadDrafts(null);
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
  // Without storage nothing outlasts the page.
  assert.equal(draftKept("C:\\one", "README.md"), false);
});

test("drafts are stored and come back on the next load", () => {
  const { storage, data } = memoryStorage({ "mugen.prefs": "{}" });
  loadDrafts(storage);
  setDraft("C:\\one", "src/a.ts", { doc: "edited", base: "a", version: "v1" });
  // Written a moment later, not on every keystroke.
  assert.equal(data.has("mugen.draft.C:\\one\nsrc/a.ts"), false);
  flushDrafts();
  assert.equal(JSON.parse(data.get("mugen.draft.C:\\one\nsrc/a.ts") ?? "{}").doc, "edited");
  assert.ok(draftKept("C:\\one", "src/a.ts"));

  // A new page (a reload or a restart) finds it.
  loadDrafts(storage);
  assert.deepEqual(getDraft("C:\\one", "src/a.ts"), { doc: "edited", base: "a", version: "v1" });
  assert.deepEqual(draftPaths("C:\\one"), ["src/a.ts"]);

  // Saving or discarding removes it at once.
  setDraft("C:\\one", "src/a.ts", null);
  assert.equal(data.has("mugen.draft.C:\\one\nsrc/a.ts"), false);
  assert.equal(data.get("mugen.prefs"), "{}");
});

test("stale and malformed drafts are dropped on load", () => {
  const now = Date.UTC(2026, 11, 13);
  const { storage, data } = memoryStorage({
    "mugen.draft.C:\\one\nfresh.ts": stored("fresh", now - DAY),
    "mugen.draft.C:\\one\nold.ts": stored("old", now - 31 * DAY),
    "mugen.draft.C:\\one\nbroken.ts": "{not json",
    "mugen.draft.C:\\one\nno-version.ts": JSON.stringify({ doc: "x", base: "y", at: now }),
    "mugen.panel.t1": "{}",
  });
  loadDrafts(storage, now);
  assert.deepEqual(draftPaths("C:\\one"), ["fresh.ts"]);
  assert.deepEqual([...data.keys()].sort(), ["mugen.draft.C:\\one\nfresh.ts", "mugen.panel.t1"]);
  assert.equal(parseStoredDraft(null, now), null);
});

test("a draft the storage has no room for stays in memory and says so", () => {
  const { storage, data } = memoryStorage({}, 200);
  loadDrafts(storage);
  setDraft("C:\\one", "big.ts", { doc: "small", base: "a", version: "v1" });
  flushDrafts();
  assert.ok(data.has("mugen.draft.C:\\one\nbig.ts"));

  setDraft("C:\\one", "big.ts", { doc: "x".repeat(500), base: "a", version: "v1" });
  flushDrafts();
  assert.equal(draftKept("C:\\one", "big.ts"), false);
  assert.equal(getDraft("C:\\one", "big.ts")?.doc.length, 500);
  // The older, smaller copy is gone, so a restart can't bring back stale text.
  assert.equal(data.has("mugen.draft.C:\\one\nbig.ts"), false);

  setDraft("C:\\one", "big.ts", { doc: "short again", base: "a", version: "v1" });
  flushDrafts();
  assert.ok(draftKept("C:\\one", "big.ts"));
});

test("drafts follow a rename and go with a delete", () => {
  loadDrafts(null);
  const d = (doc: string) => ({ doc, base: "", version: "v1" });
  setDraft("C:\\one", "src/a.ts", d("a"));
  setDraft("C:\\one", "src/lib/b.ts", d("b"));
  setDraft("C:\\one", "src-old/c.ts", d("c"));
  moveDrafts("C:\\one", "src", "code");
  assert.deepEqual(draftPaths("C:\\one").sort(), ["code/a.ts", "code/lib/b.ts", "src-old/c.ts"]);
  assert.equal(getDraft("C:\\one", "code/lib/b.ts")?.doc, "b");
  moveDrafts("C:\\one", "code/a.ts", "code/z.ts");
  assert.equal(getDraft("C:\\one", "code/z.ts")?.doc, "a");
  dropDrafts("C:\\one", "code");
  assert.deepEqual(draftPaths("C:\\one"), ["src-old/c.ts"]);
  assert.ok(underPath("a/b", "a") && underPath("a", "a") && !underPath("ab", "a"));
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
