import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { folderFiles, rankFiles, readFolderFile, walkFiles } from "../src/files.ts";

const files = [
  "README.md",
  "apps/web/src/App.tsx",
  "apps/web/src/app/Composer.tsx",
  "apps/web/src/app/app.css",
  "apps/server/src/index.ts",
  "docs/architecture.md",
];

test("a file name match comes before a path match, then letters in order", () => {
  assert.deepEqual(rankFiles(files, "app.css"), ["apps/web/src/app/app.css"]);
  // Name starts with "app" before a folder called app.
  assert.deepEqual(rankFiles(files, "app").slice(0, 2), ["apps/web/src/App.tsx", "apps/web/src/app/app.css"]);
  assert.deepEqual(rankFiles(files, "server/index"), ["apps/server/src/index.ts"]);
  assert.deepEqual(rankFiles(files, "cmpsr"), ["apps/web/src/app/Composer.tsx"]);
  assert.deepEqual(rankFiles(files, "web\\src\\App"), ["apps/web/src/App.tsx", "apps/web/src/app/app.css", "apps/web/src/app/Composer.tsx"]);
  assert.deepEqual(rankFiles(files, "nothing-like-this"), []);
});

test("an empty query lists the shallowest files first", () => {
  assert.deepEqual(rankFiles(files, "", 2), ["README.md", "docs/architecture.md"]);
});

function tree(): string {
  const dir = mkdtempSync(join(tmpdir(), "mugen-files-"));
  mkdirSync(join(dir, "src", "deep"), { recursive: true });
  mkdirSync(join(dir, "node_modules", "pkg"), { recursive: true });
  writeFileSync(join(dir, "src", "main.ts"), "");
  writeFileSync(join(dir, "src", "deep", "util.ts"), "");
  writeFileSync(join(dir, "node_modules", "pkg", "index.js"), "");
  writeFileSync(join(dir, "notes.txt"), "");
  writeFileSync(join(dir, "debug.log"), "");
  return dir;
}

test("a folder without git is walked, without dependency folders", () => {
  const dir = tree();
  assert.deepEqual(walkFiles(dir).sort(), ["debug.log", "notes.txt", "src/deep/util.ts", "src/main.ts"]);
  assert.equal(walkFiles(dir, 2).length, 2);
});

test("in a repository, git's list leaves out ignored files", async () => {
  const dir = tree();
  writeFileSync(join(dir, ".gitignore"), "node_modules/\n*.log\n");
  execFileSync("git", ["init", "-q"], { cwd: dir });
  execFileSync("git", ["add", "src/main.ts"], { cwd: dir });
  assert.deepEqual((await folderFiles(dir)).sort(), [".gitignore", "notes.txt", "src/deep/util.ts", "src/main.ts"]);
  // From a subfolder, paths are relative to it.
  assert.deepEqual((await folderFiles(join(dir, "src"))).sort(), ["deep/util.ts", "main.ts"]);
  await assert.rejects(folderFiles(join(dir, "missing")), /not a folder/);
});

test("readFolderFile shows text files inside the folder only", () => {
  const root = mkdtempSync(join(tmpdir(), "mugen-view-"));
  const dir = join(root, "project");
  mkdirSync(join(dir, "src"), { recursive: true });
  writeFileSync(join(dir, "src", "a.ts"), "export const a = 1;\n");
  writeFileSync(join(dir, "..notes"), "dots in the name\n");
  writeFileSync(join(dir, "logo.bin"), Buffer.from([1, 0, 2]));
  writeFileSync(join(root, "secret.txt"), "outside\n");
  assert.deepEqual(readFolderFile(dir, "src/a.ts"), { text: "export const a = 1;\n" });
  assert.deepEqual(readFolderFile(dir, "..notes"), { text: "dots in the name\n" });
  assert.equal(readFolderFile(dir, "logo.bin").text, null);
  assert.equal(readFolderFile(dir, "src").text, null);
  assert.equal(readFolderFile(dir, "gone.ts").note, "This file no longer exists.");
  assert.throws(() => readFolderFile(dir, "../secret.txt"), /outside/);
  assert.throws(() => readFolderFile(dir, join(root, "secret.txt")), /outside/);
});
