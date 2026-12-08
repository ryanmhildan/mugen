import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DATA_DIR } from "../src/db.ts";
import { createWorktree, removeWorktree, repoInfo } from "../src/worktree.ts";

const run = (cwd: string, ...args: string[]) => execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8" });

function makeRepo(commit = true): string {
  const repo = mkdtempSync(join(tmpdir(), "mugen-wt-"));
  run(repo, "init", "-q", "-b", "main");
  run(repo, "config", "user.name", "Mugen Test");
  run(repo, "config", "user.email", "test@example.invalid");
  run(repo, "config", "commit.gpgsign", "false");
  run(repo, "config", "core.autocrlf", "false");
  if (commit) {
    mkdirSync(join(repo, "src"));
    writeFileSync(join(repo, "src", "app.txt"), "one\n");
    run(repo, "add", "-A");
    run(repo, "commit", "-q", "-m", "first");
  }
  return repo;
}

test("repoInfo tells a repository from a plain folder", async () => {
  const repo = makeRepo();
  const info = await repoInfo(join(repo, "src"));
  assert.equal(info?.branch, "main");
  assert.equal(info?.hasCommit, true);
  assert.equal(await repoInfo(mkdtempSync(join(tmpdir(), "mugen-plain-"))), null);
});

test("a worktree gets its own branch, under Mugen's data folder", async () => {
  const repo = makeRepo();
  const { worktree, cwd } = await createWorktree(repo, "0a1b2c3d-0000-4000-8000-000000000000");
  assert.equal(worktree.branch, "mugen/0a1b2c3d");
  assert.equal(worktree.baseBranch, "main");
  assert.ok(worktree.path.startsWith(join(DATA_DIR, "worktrees")));
  assert.equal(cwd, worktree.path);
  assert.equal(readFileSync(join(cwd, "src", "app.txt"), "utf8"), "one\n");
  assert.equal(run(cwd, "branch", "--show-current").trim(), "mugen/0a1b2c3d");
  // The repository's own checkout is untouched.
  assert.equal(run(repo, "branch", "--show-current").trim(), "main");
});

test("a thread started in a subfolder works in the same subfolder of its worktree", async () => {
  const repo = makeRepo();
  const { worktree, cwd } = await createWorktree(join(repo, "src"), "11111111-0000-4000-8000-000000000000");
  assert.equal(cwd, join(worktree.path, "src"));
});

test("a clean worktree is removed and its branch kept", async () => {
  const repo = makeRepo();
  const { worktree } = await createWorktree(repo, "22222222-0000-4000-8000-000000000000");
  const result = await removeWorktree(worktree);
  assert.equal(result.removed, true);
  assert.equal(existsSync(worktree.path), false);
  assert.match(run(repo, "branch", "--list", worktree.branch), /mugen\/22222222/);
});

test("a worktree with uncommitted changes is kept", async () => {
  const repo = makeRepo();
  const { worktree, cwd } = await createWorktree(repo, "33333333-0000-4000-8000-000000000000");
  writeFileSync(join(cwd, "src", "app.txt"), "changed\n");
  const result = await removeWorktree(worktree);
  assert.equal(result.removed, false);
  assert.match(result.message, /uncommitted changes/);
  assert.equal(existsSync(worktree.path), true);
});

test("a folder that is not a repository, or has no commit, can't have a worktree", async () => {
  await assert.rejects(createWorktree(mkdtempSync(join(tmpdir(), "mugen-plain-")), "44444444-x"), /not in a git repository/);
  await assert.rejects(createWorktree(makeRepo(false), "55555555-x"), /first commit/);
});
