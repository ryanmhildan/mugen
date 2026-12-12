import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { folderFiles, forgetFiles, rankFiles, readFolderFile, walkFiles, writeFolderFile } from "../src/files.ts";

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
  // A tracked file deleted from the disk is still in the index, but not in the list.
  rmSync(join(dir, "src", "main.ts"));
  forgetFiles();
  assert.deepEqual((await folderFiles(dir)).sort(), [".gitignore", "notes.txt", "src/deep/util.ts"]);
});

test("readFolderFile shows text files inside the folder only", () => {
  const root = mkdtempSync(join(tmpdir(), "mugen-view-"));
  const dir = join(root, "project");
  mkdirSync(join(dir, "src"), { recursive: true });
  writeFileSync(join(dir, "src", "a.ts"), "export const a = 1;\n");
  writeFileSync(join(dir, "..notes"), "dots in the name\n");
  writeFileSync(join(dir, "logo.bin"), Buffer.from([1, 0, 2]));
  writeFileSync(join(root, "secret.txt"), "outside\n");
  assert.equal(readFolderFile(dir, "src/a.ts").text, "export const a = 1;\n");
  assert.match(readFolderFile(dir, "src/a.ts").version ?? "", /^[0-9a-f]{16}$/);
  assert.equal(readFolderFile(dir, "..notes").text, "dots in the name\n");
  assert.equal(readFolderFile(dir, "logo.bin").text, null);
  assert.equal(readFolderFile(dir, "src").text, null);
  assert.equal(readFolderFile(dir, "gone.ts").note, "This file no longer exists.");
  assert.throws(() => readFolderFile(dir, "../secret.txt"), /outside/);
  assert.throws(() => readFolderFile(dir, join(root, "secret.txt")), /outside/);
});

test("writeFolderFile saves text files inside the folder, unless they changed since they were read", () => {
  const root = mkdtempSync(join(tmpdir(), "mugen-edit-"));
  const dir = join(root, "project");
  mkdirSync(join(dir, "src"), { recursive: true });
  mkdirSync(join(dir, ".git"));
  writeFileSync(join(dir, "src", "a.ts"), "one\r\ntwo\r\n");
  writeFileSync(join(dir, ".git", "config"), "[core]\n");
  writeFileSync(join(dir, "latin1.txt"), Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]));
  writeFileSync(join(root, "secret.txt"), "outside\n");

  const read = readFolderFile(dir, "src/a.ts");
  const saved = writeFolderFile(dir, "src/a.ts", "one\r\ntwo!\r\n", read.version);
  assert.ok("version" in saved);
  // Written as given, line endings included.
  assert.equal(readFileSync(join(dir, "src", "a.ts"), "utf8"), "one\r\ntwo!\r\n");
  assert.equal(readFolderFile(dir, "src/a.ts").version, saved.version);

  // The old version no longer matches: nothing is written.
  assert.deepEqual(writeFolderFile(dir, "src/a.ts", "stale\n", read.version), { conflict: true });
  assert.equal(readFileSync(join(dir, "src", "a.ts"), "utf8"), "one\r\ntwo!\r\n");
  // Without a version it overwrites.
  assert.ok("version" in writeFolderFile(dir, "src/a.ts", "forced\n"));
  assert.equal(readFileSync(join(dir, "src", "a.ts"), "utf8"), "forced\n");

  assert.throws(() => writeFolderFile(dir, "../secret.txt", "x"), /outside/);
  assert.throws(() => writeFolderFile(dir, join(root, "secret.txt"), "x"), /outside/);
  assert.equal(readFileSync(join(root, "secret.txt"), "utf8"), "outside\n");
  assert.throws(() => writeFolderFile(dir, ".git/config", "x"), /\.git/);
  assert.throws(() => writeFolderFile(dir, "new.ts", "x"), /no longer exists/);
  assert.throws(() => writeFolderFile(dir, "src", "x"), /Not a file/);
  assert.throws(() => writeFolderFile(dir, "src/a.ts", "a\0b"), /NUL/);
  // A file that isn't UTF-8 is shown but never changed.
  assert.match(readFolderFile(dir, "latin1.txt").readOnly ?? "", /UTF-8/);
  assert.throws(() => writeFolderFile(dir, "latin1.txt", "cafe\n"), /UTF-8/);
  assert.deepEqual([...readFileSync(join(dir, "latin1.txt"))], [0x63, 0x61, 0x66, 0xe9, 0x0a]);
});
