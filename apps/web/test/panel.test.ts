import { test } from "node:test";
import assert from "node:assert/strict";
import { buildTree, filterFiles } from "../src/app/fileTree.ts";
import { localUrls, normalizeUrl } from "../src/app/urls.ts";
import { EMPTY_PANEL, activeTab, addTab, closeTab, openUrl, parsePanel, showKind, tabLabel, terminalIdFor } from "../src/app/panelTabs.ts";

test("buildTree puts folders first, sorted the way a file manager does", () => {
  const tree = buildTree(["src/b.ts", "README.md", "src/a10.ts", "src/a2.ts", "docs/x.md", "src/lib/c.ts"]);
  assert.deepEqual(tree.dirs.map((d) => d.path), ["docs", "src"]);
  assert.deepEqual(tree.files.map((f) => f.path), ["README.md"]);
  const src = tree.dirs[1];
  assert.deepEqual(src.dirs.map((d) => d.path), ["src/lib"]);
  assert.deepEqual(src.files.map((f) => f.name), ["a2.ts", "a10.ts", "b.ts"]);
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
