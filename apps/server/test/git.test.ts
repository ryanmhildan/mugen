import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitCommit, gitFileDiff, gitStatus } from "../src/git.ts";

const repo = mkdtempSync(join(tmpdir(), "mugen-git-"));
const git = (...args: string[]) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" });
git("init", "-q", "-b", "main");
git("config", "user.name", "Mugen Test");
git("config", "user.email", "test@example.invalid");
git("config", "commit.gpgsign", "false");
writeFileSync(join(repo, "hello.txt"), "one\n");
git("add", "-A");
git("commit", "-q", "-m", "first");

test("status lists the branch, edits and new files", async () => {
  writeFileSync(join(repo, "hello.txt"), "one\ntwo\n");
  writeFileSync(join(repo, "new file.txt"), "new\n");
  const status = await gitStatus("t1", repo);
  assert.equal(status.repo, true);
  assert.equal(status.branch, "main");
  assert.deepEqual(
    status.files.map((f) => [f.code, f.path]).sort(),
    [
      [" M", "hello.txt"],
      ["??", "new file.txt"],
    ],
  );
});

test("a file diff compares the last commit with the disk", async () => {
  const { diff } = await gitFileDiff(repo, "hello.txt");
  assert.deepEqual(diff, { path: "hello.txt", oldText: "one\n", newText: "one\ntwo\n" });
  const added = await gitFileDiff(repo, "new file.txt");
  assert.equal(added.diff?.oldText, null);
});

test("a file diff never leaves the repository", async () => {
  await assert.rejects(gitFileDiff(repo, "../secret.txt"), /outside the repository/);
  await assert.rejects(gitFileDiff(repo, join(tmpdir(), "x.txt")), /outside the repository/);
});

test("in a subfolder, status gives the folder's prefix and diffs still read from the root", async () => {
  const sub = join(repo, "apps", "web");
  mkdirSync(sub, { recursive: true });
  writeFileSync(join(sub, "page.ts"), "a\n");
  git("add", "-A");
  git("commit", "-q", "-m", "sub");
  writeFileSync(join(sub, "page.ts"), "a\nb\n");
  const status = await gitStatus("t2", sub);
  assert.equal(status.prefix, "apps/web/");
  assert.ok(status.files.some((f) => f.path === "apps/web/page.ts"));
  const { diff } = await gitFileDiff(sub, "apps/web/page.ts");
  assert.deepEqual(diff, { path: "apps/web/page.ts", oldText: "a\n", newText: "a\nb\n" });
  assert.equal((await gitStatus("t1", repo)).prefix, "");
  git("checkout", "-q", "--", ".");
});

test("binary files are not shown", async () => {
  writeFileSync(join(repo, "image.bin"), Buffer.from([0, 1, 2, 0]));
  const result = await gitFileDiff(repo, "image.bin");
  assert.equal(result.diff, null);
  assert.equal(result.note, "Binary file.");
});

test("commit stages everything, and an empty commit says so", async () => {
  await assert.rejects(gitCommit(repo, "   "), /Write a commit message/);
  await gitCommit(repo, "second");
  assert.equal((await gitStatus("t1", repo)).files.length, 0);
  assert.match(git("log", "-1", "--format=%s"), /second/);
  await assert.rejects(gitCommit(repo, "again"), /Nothing to commit/);
});

test("a folder without git is not a repo", async () => {
  const plain = mkdtempSync(join(tmpdir(), "mugen-plain-"));
  const status = await gitStatus("t2", plain);
  assert.equal(status.repo, false);
  assert.deepEqual(status.files, []);
});
