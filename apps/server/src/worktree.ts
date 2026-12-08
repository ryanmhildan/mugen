import { createHash } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import type { ThreadWorktree } from "@mugen/contracts";
import { DATA_DIR } from "./db.ts";
import { git } from "./git.ts";

// A thread can work in its own git worktree, on its own branch, so several
// agents can change the same repository at once without overwriting each
// other. Mugen makes the worktree and removes it when it is clean; the branch
// always stays, and pushing or merging is left to the user.

export interface RepoInfo {
  /** The repository's top-level folder. */
  top: string;
  /** The checked-out branch, or null on a detached HEAD. */
  branch: string | null;
  /** False in a repository without a commit yet. */
  hasCommit: boolean;
}

/** The repository a folder belongs to, or null when it isn't in one. */
export async function repoInfo(cwd: string): Promise<RepoInfo | null> {
  const top = await git(cwd, ["rev-parse", "--show-toplevel"]);
  if (top.notFound) throw new Error("git was not found. Install Git to use worktrees.");
  if (!top.ok) return null;
  const head = await git(cwd, ["rev-parse", "--verify", "--quiet", "HEAD"]);
  const branch = await git(cwd, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
  return {
    top: resolve(top.stdout.trim()),
    branch: branch.ok ? branch.stdout.trim() || null : null,
    hasCommit: head.ok,
  };
}

/** Where Mugen keeps the worktrees of one repository. */
function worktreeRoot(repoTop: string): string {
  const hash = createHash("sha1").update(repoTop.toLowerCase()).digest("hex").slice(0, 8);
  return join(DATA_DIR, "worktrees", `${basename(repoTop)}-${hash}`);
}

/**
 * Makes a worktree for a new thread, on branch mugen/<id> from the current
 * HEAD. Returns it with the folder the thread works in: the same place inside
 * the worktree as `cwd` is inside the repository.
 */
export async function createWorktree(cwd: string, threadId: string): Promise<{ worktree: ThreadWorktree; cwd: string }> {
  const repo = await repoInfo(cwd);
  if (!repo) throw new Error("This folder is not in a git repository, so it can't have its own worktree.");
  if (!repo.hasCommit) throw new Error("Make a first commit in this repository before starting a thread in its own worktree.");

  const short = threadId.replace(/-/g, "").slice(0, 8);
  const branch = `mugen/${short}`;
  const root = worktreeRoot(repo.top);
  mkdirSync(root, { recursive: true });
  const path = join(root, short);
  if (existsSync(path)) throw new Error(`A worktree folder already exists at ${path}.`);

  const added = await git(repo.top, ["worktree", "add", "-b", branch, path, "HEAD"], 120_000);
  if (!added.ok) throw new Error(`git worktree add failed: ${(added.stderr || added.stdout).trim()}`);

  // Where cwd sits inside the repository ("src/app/" or ""). Asked from git, as
  // a temp path can be spelled differently (short 8.3 names) from the top level.
  const prefix = await git(cwd, ["rev-parse", "--show-prefix"]);
  const inside = prefix.ok ? prefix.stdout.trim().replace(/\/+$/, "") : "";
  return {
    worktree: { repo: repo.top, path, branch, baseBranch: repo.branch },
    cwd: inside ? join(path, inside) : path,
  };
}

/**
 * Removes a thread's worktree when it has no uncommitted changes. The branch is
 * kept either way. Returns what happened, for a notice to the user.
 */
export async function removeWorktree(worktree: ThreadWorktree): Promise<{ removed: boolean; message: string }> {
  if (!existsSync(worktree.path)) {
    await git(worktree.repo, ["worktree", "prune"]);
    return { removed: true, message: `Branch ${worktree.branch} is kept.` };
  }
  const result = await git(worktree.repo, ["worktree", "remove", worktree.path], 60_000);
  if (result.ok) return { removed: true, message: `Its worktree was removed; branch ${worktree.branch} is kept.` };
  return {
    removed: false,
    message: `Its worktree has uncommitted changes, so it was kept at ${worktree.path} (branch ${worktree.branch}).`,
  };
}
