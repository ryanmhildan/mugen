import { test } from "node:test";
import assert from "node:assert/strict";
import { buildTree, filterFiles } from "../src/app/fileTree.ts";
import { localUrls, normalizeUrl } from "../src/app/urls.ts";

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
