import { test } from "node:test";
import assert from "node:assert/strict";
import { buildTree, filterFiles } from "../src/app/fileTree.ts";
import { localUrls, normalizeUrl } from "../src/app/urls.ts";
import {
  EMPTY_PANEL,
  activeTab,
  addTab,
  clearFind,
  closeTab,
  dropTarget,
  moveTab,
  openDiff,
  openFile,
  openSearch,
  openUrl,
  parsePanel,
  shiftTab,
  showKind,
  tabLabel,
  terminalIdFor,
  type PanelState,
} from "../src/app/panelTabs.ts";

test("buildTree puts folders first, sorted the way a file manager does", () => {
  const tree = buildTree(["src/b.ts", "README.md", "src/a10.ts", "src/a2.ts", "docs/x.md", "src/lib/c.ts"]);
  assert.deepEqual(tree.dirs.map((d) => d.path), ["docs", "src"]);
  assert.deepEqual(tree.files.map((f) => f.path), ["README.md"]);
  const src = tree.dirs[1];
  assert.deepEqual(src.dirs.map((d) => d.path), ["src/lib"]);
  assert.deepEqual(src.files.map((f) => f.name), ["a2.ts", "a10.ts", "b.ts"]);
  // Empty folders the list can't show come from the second argument.
  const withEmpty = buildTree(["src/b.ts"], ["empty", "src/new/deeper", ""]);
  assert.deepEqual(withEmpty.dirs.map((d) => d.path), ["empty", "src"]);
  assert.deepEqual(withEmpty.dirs[1].dirs.map((d) => d.path), ["src/new"]);
  assert.deepEqual(withEmpty.dirs[1].dirs[0].dirs.map((d) => d.path), ["src/new/deeper"]);
});

test("filterFiles needs every word and ranks file names first", () => {
  const files = ["src/app/Composer.tsx", "docs/composer-notes.md", "src/composer/index.ts", "README.md"];
  assert.deepEqual(filterFiles(files, "composer"), ["src/app/Composer.tsx", "docs/composer-notes.md", "src/composer/index.ts"]);
  assert.deepEqual(filterFiles(files, "src index"), ["src/composer/index.ts"]);
  assert.deepEqual(filterFiles(files, "nothing"), []);
});

test("normalizeUrl accepts ports, local hosts and plain domains", () => {
  assert.equal(normalizeUrl("5173"), "http://localhost:5173");
  assert.equal(normalizeUrl("5173/#/design"), "http://localhost:5173/#/design");
  assert.equal(normalizeUrl("localhost:3000/app"), "http://localhost:3000/app");
  assert.equal(normalizeUrl("0.0.0.0:8080"), "http://localhost:8080");
  assert.equal(normalizeUrl("example.com"), "https://example.com");
  assert.equal(normalizeUrl("https://example.com/x"), "https://example.com/x");
  assert.equal(normalizeUrl("javascript:alert(1)"), null);
  assert.equal(normalizeUrl("hello world"), null);
});

test("localUrls finds the addresses a dev server prints, through color codes", () => {
  const out = "\x1b[32m  ➜  Local:   \x1b[1mhttp://localhost:5173/\x1b[22m\x1b[39m\n  Network: http://0.0.0.0:5173.\n";
  assert.deepEqual(localUrls(out), ["http://localhost:5173/", "http://localhost:5173"]);
  assert.deepEqual(localUrls("see https://example.com:8080"), []);
});

test("panel tabs: Review and Files open once, terminals and browsers again and again", () => {
  let s = EMPTY_PANEL;
  s = addTab(s, "review");
  s = addTab(s, "terminal");
  s = addTab(s, "terminal");
  s = addTab(s, "review");
  assert.deepEqual(s.tabs.map((t) => t.id), ["review-1", "terminal-1", "terminal-2"]);
  assert.equal(s.active, "review-1");
  s = showKind(s, "browser");
  assert.equal(s.active, "browser-1");
  assert.equal(tabLabel(activeTab(s)!), "New tab");
  assert.equal(terminalIdFor("t1", s.tabs[2]), "thread:t1:2");
});

test("closing a tab shows its neighbour and numbers keep counting up", () => {
  let s = addTab(addTab(addTab(EMPTY_PANEL, "terminal"), "terminal"), "terminal");
  s = closeTab({ ...s, active: "terminal-2" }, "terminal-2");
  assert.equal(s.active, "terminal-3");
  s = closeTab(s, "terminal-3");
  assert.equal(s.active, "terminal-1");
  s = addTab(s, "terminal");
  assert.equal(s.active, "terminal-2");
  s = closeTab(closeTab(s, "terminal-1"), "terminal-2");
  assert.deepEqual(s, { tabs: [], active: null });
});

test("openUrl fills an empty browser tab before adding one", () => {
  let s = addTab(EMPTY_PANEL, "browser");
  s = openUrl(s, "http://localhost:5173");
  assert.deepEqual(s.tabs.map((t) => [t.id, t.url]), [["browser-1", "http://localhost:5173"]]);
  s = openUrl(s, "http://localhost:3000");
  assert.equal(s.tabs.length, 2);
  assert.equal(tabLabel(activeTab(s)!), "localhost:3000");
});

test("parsePanel drops what it doesn't recognise", () => {
  assert.deepEqual(parsePanel(null), EMPTY_PANEL);
  assert.deepEqual(parsePanel("{bad"), EMPTY_PANEL);
  const s = parsePanel(JSON.stringify({ tabs: [{ id: "terminal-1", kind: "terminal", n: 1 }, { id: "x", kind: "shell", n: 1 }], active: "x" }));
  assert.deepEqual(s, { tabs: [{ id: "terminal-1", kind: "terminal", n: 1 }], active: "terminal-1" });
});

const four = (): PanelState => ["review", "files", "terminal", "browser"].reduce((s, k) => addTab(s, k as never), EMPTY_PANEL);
const order = (s: PanelState) => s.tabs.map((t) => t.id).join(" ");

test("moveTab puts a tab before another, or at the end, and keeps the shown tab", () => {
  const s = { ...four(), active: "files-1" };
  assert.equal(order(s), "review-1 files-1 terminal-1 browser-1");
  assert.equal(order(moveTab(s, "browser-1", "review-1")), "browser-1 review-1 files-1 terminal-1");
  assert.equal(order(moveTab(s, "review-1", null)), "files-1 terminal-1 browser-1 review-1");
  assert.equal(order(moveTab(s, "review-1", "terminal-1")), "files-1 review-1 terminal-1 browser-1");
  assert.equal(moveTab(s, "review-1", "terminal-1").active, "files-1");
  // Nothing to do: the same state comes back.
  assert.equal(moveTab(s, "files-1", "terminal-1"), s);
  assert.equal(moveTab(s, "files-1", "files-1"), s);
  assert.equal(moveTab(s, "nope", null), s);
  assert.equal(moveTab(s, "files-1", "nope"), s);
});

test("shiftTab moves one place, and stops at the ends", () => {
  const s = four();
  assert.equal(order(shiftTab(s, "files-1", -1)), "files-1 review-1 terminal-1 browser-1");
  assert.equal(order(shiftTab(s, "files-1", 1)), "review-1 terminal-1 files-1 browser-1");
  assert.equal(order(shiftTab(s, "terminal-1", 1)), "review-1 files-1 browser-1 terminal-1");
  assert.equal(shiftTab(s, "review-1", -1), s);
  assert.equal(shiftTab(s, "browser-1", 1), s);
});

test("dropTarget picks the tab past the pointer, and nothing where the tab already is", () => {
  const s = four();
  // Four tabs, 100px wide each, from x = 0.
  const edges = s.tabs.map((t, i) => ({ id: t.id, left: i * 100, right: i * 100 + 90 }));
  assert.equal(dropTarget(s, "browser-1", 10, edges), "review-1");
  assert.equal(dropTarget(s, "review-1", 260, edges), "browser-1");
  assert.equal(dropTarget(s, "review-1", 390, edges), null);
  // Over its own left or right half, or just after itself: it stays.
  assert.equal(dropTarget(s, "files-1", 110, edges), undefined);
  assert.equal(dropTarget(s, "files-1", 160, edges), undefined);
  assert.equal(dropTarget(s, "browser-1", 390, edges), undefined);
});

test("openDiff opens one tab per file, named after the file", () => {
  const one = openDiff(EMPTY_PANEL, "apps/web/src/App.tsx");
  assert.deepEqual(one.tabs, [{ id: "diff-1", kind: "diff", n: 1, path: "apps/web/src/App.tsx" }]);
  assert.equal(tabLabel(one.tabs[0]!), "App.tsx");
  const two = openDiff(addTab(one, "files"), "README.md");
  assert.equal(order(two), "diff-1 files-1 diff-2");
  assert.equal(two.active, "diff-2");
  // The same file again shows its tab.
  const again = openDiff(two, "apps/web/src/App.tsx");
  assert.equal(again.tabs.length, 3);
  assert.equal(again.active, "diff-1");
  assert.deepEqual(parsePanel(JSON.stringify(two)), two);
  // A diff tab without its file is dropped.
  assert.deepEqual(parsePanel(JSON.stringify({ tabs: [{ id: "diff-1", kind: "diff", n: 1 }] })).tabs, []);
});

test("openSearch opens Files for searching, clears any open file, and find is not kept across reloads", () => {
  const first = openSearch(EMPTY_PANEL);
  assert.deepEqual(first, { tabs: [{ id: "files-1", kind: "files", n: 1, find: 1 }], active: "files-1" });
  // Asking again bumps find so the search box focuses again.
  const again = openSearch(first);
  assert.equal(again.tabs[0]?.find, 2);
  // Leaving an open file behind clears path and line, and opening a file clears find.
  const viewing = openFile(addTab(EMPTY_PANEL, "review"), "src/App.tsx", 12);
  const searched = openSearch(viewing);
  assert.equal(searched.active, "files-1");
  assert.deepEqual(searched.tabs[1], { id: "files-1", kind: "files", n: 1, seq: 1, find: 1 });
  assert.equal(openFile(searched, "README.md").tabs[1]?.find, undefined);
  // clearFind and parsePanel both drop the transient find counter.
  assert.equal(clearFind(searched).tabs[1]?.find, undefined);
  assert.equal(clearFind(viewing), viewing);
  assert.equal(parsePanel(JSON.stringify(searched)).tabs[1]?.find, undefined);
});
