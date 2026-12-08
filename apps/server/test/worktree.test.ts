import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DATA_DIR } from "../src/db.ts";
import { createWorktree, discardWorktree, listWorktrees, mergeWorktree, removeWorktree, repoInfo } from "../src/worktree.ts";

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

const commitIn = (cwd: string, file: string, text: string) => {
  writeFileSync(join(cwd, file), text);
  run(cwd, "add", "-A");
  run(cwd, "commit", "-q", "-m", `edit ${file}`);
};

test("a thread's commits merge into the branch it came from", async () => {
  const repo = makeRepo();
  const { worktree, cwd } = await createWorktree(repo, "66666666-0000-4000-8000-000000000000");
  await assert.rejects(mergeWorktree(worktree), /Nothing to merge/);
  writeFileSync(join(cwd, "src", "app.txt"), "two\n");
  await assert.rejects(mergeWorktree(worktree), /Commit or discard/);
  commitIn(cwd, "src/app.txt", "two\n");
  assert.equal(await mergeWorktree(worktree), "Merged 1 commit from mugen/66666666 into main.");
  assert.equal(readFileSync(join(repo, "src", "app.txt"), "utf8"), "two\n");
});

test("a merge needs the base branch checked out and clean, and conflicts are undone", async () => {
  const repo = makeRepo();
  const { worktree, cwd } = await createWorktree(repo, "77777777-0000-4000-8000-000000000000");
  commitIn(cwd, "src/app.txt", "from the thread\n");

  run(repo, "switch", "-q", "-c", "other");
  await assert.rejects(mergeWorktree(worktree), /has other checked out/);
  run(repo, "switch", "-q", "main");

  writeFileSync(join(repo, "src", "app.txt"), "uncommitted\n");
  await assert.rejects(mergeWorktree(worktree), /uncommitted changes/);

  commitIn(repo, "src/app.txt", "from main\n");
  await assert.rejects(mergeWorktree(worktree), /conflicts in src\/app.txt, so it was undone/);
  assert.equal(run(repo, "status", "--porcelain").trim(), "");
  assert.equal(readFileSync(join(repo, "src", "app.txt"), "utf8"), "from main\n");
});

test("branches without a thread are listed and can be cleaned up", async () => {
  const repo = makeRepo();
  const live = await createWorktree(repo, "88888888-0000-4000-8000-000000000000");
  const left = await createWorktree(repo, "99999999-0000-4000-8000-000000000000");
  commitIn(left.cwd, "src/new.txt", "left behind\n");
  writeFileSync(join(left.cwd, "src", "app.txt"), "dirty\n");
  const threads = [{ id: "t-live", worktree: live.worktree }];

  const list = await listWorktrees([repo], threads);
  const byBranch = Object.fromEntries(list.map((w) => [w.branch, w]));
  assert.equal(byBranch["mugen/88888888"].threadId, "t-live");
  assert.deepEqual(
    { thread: byBranch["mugen/99999999"].threadId, changes: byBranch["mugen/99999999"].changes, unmerged: byBranch["mugen/99999999"].unmerged },
    { thread: null, changes: 1, unmerged: 1 },
  );

  await assert.rejects(discardWorktree(repo, "mugen/88888888", true, threads), /Delete the thread instead/);
  await assert.rejects(discardWorktree(repo, "main", true, threads), /Only branches Mugen made/);

  assert.equal(await discardWorktree(repo, "mugen/99999999", false, threads), "mugen/99999999: worktree removed.");
  assert.equal(existsSync(left.worktree.path), false);
  assert.equal((await listWorktrees([repo], threads)).find((w) => w.branch === "mugen/99999999")?.path, null);

  assert.equal(await discardWorktree(repo, "mugen/99999999", true, threads), "mugen/99999999: branch deleted.");
  assert.equal(run(repo, "branch", "--list", "mugen/99999999").trim(), "");
});
