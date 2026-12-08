import { createHash } from "node:crypto";
import { existsSync, mkdirSync, realpathSync } from "node:fs";
import { basename, isAbsolute, join, relative, resolve } from "node:path";
import type { MugenWorktree, ThreadWorktree } from "@mugen/contracts";
import { DATA_DIR, rememberWorktreeRepo } from "./db.ts";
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

const output = (r: { stdout: string; stderr: string }) => (r.stderr || r.stdout).trim();
const lines = (text: string) => text.split("\n").map((l) => l.trim()).filter(Boolean);
/** A path as the file system spells it: long names for 8.3 ones, links followed. */
function realPath(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    return resolve(path);
  }
}
const samePath = (a: string, b: string) =>
  process.platform === "win32" ? realPath(a).toLowerCase() === realPath(b).toLowerCase() : realPath(a) === realPath(b);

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
  if (!added.ok) throw new Error(`git worktree add failed: ${output(added)}`);
  rememberWorktreeRepo(repo.top);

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

/** Commits on `branch` that `base` (the checked-out branch when null) does not have. */
export async function unmergedCount(repo: string, base: string | null, branch: string): Promise<number> {
  const r = await git(repo, ["rev-list", "--count", `${base ?? "HEAD"}..${branch}`]);
  return r.ok ? Number(r.stdout.trim()) || 0 : 0;
}

/**
 * Merges a thread's branch into the branch its worktree was made from, in the
 * repository's own checkout. Only committed work is merged, and only when that
 * checkout is on the base branch and clean. A merge with conflicts is undone.
 */
export async function mergeWorktree(worktree: ThreadWorktree): Promise<string> {
  const base = worktree.baseBranch;
  if (!base) throw new Error("This worktree was made from a detached HEAD, so there is no branch to merge into.");
  const own = await git(worktree.path, ["status", "--porcelain"]);
  if (!own.ok) throw new Error(`git status failed: ${output(own)}`);
  if (own.stdout.trim()) throw new Error("Commit or discard the thread's changes first: only commits are merged.");
  const count = await unmergedCount(worktree.repo, base, worktree.branch);
  if (count === 0) throw new Error(`Nothing to merge: ${base} already has every commit of ${worktree.branch}.`);

  const head = await git(worktree.repo, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
  const current = head.ok ? head.stdout.trim() : null;
  if (current !== base) {
    throw new Error(`The repository has ${current ?? "a detached HEAD"} checked out. Switch it to ${base} to merge there.`);
  }
  const local = await git(worktree.repo, ["status", "--porcelain", "--untracked-files=no"]);
  if (local.stdout.trim()) throw new Error(`${base} has uncommitted changes in ${worktree.repo}. Commit or stash them first.`);

  const merged = await git(worktree.repo, ["merge", "--no-ff", "--no-edit", worktree.branch], 120_000);
  if (!merged.ok) {
    const conflicts = lines((await git(worktree.repo, ["diff", "--name-only", "--diff-filter=U"])).stdout);
    await git(worktree.repo, ["merge", "--abort"]);
    throw new Error(
      conflicts.length
        ? `Merging conflicts in ${conflicts.join(", ")}, so it was undone. Ask the agent to merge ${base} into its branch first, or merge it yourself.`
        : `git merge failed: ${output(merged)}`,
    );
  }
  return `Merged ${count} commit${count === 1 ? "" : "s"} from ${worktree.branch} into ${base}.`;
}

/** The mugen/* branches of these repositories, with their worktrees and threads. */
export async function listWorktrees(
  repos: string[],
  threads: { id: string; worktree?: ThreadWorktree | null }[],
): Promise<MugenWorktree[]> {
  const found: MugenWorktree[] = [];
  for (const repo of repos) {
    if (!existsSync(repo)) continue;
    const refs = await git(repo, ["for-each-ref", "--format=%(refname:short)", "refs/heads/mugen/"]);
    if (!refs.ok) continue;
    const paths = new Map<string, string>();
    let path: string | null = null;
    for (const line of lines((await git(repo, ["worktree", "list", "--porcelain"])).stdout)) {
      if (line.startsWith("worktree ")) path = resolve(line.slice("worktree ".length));
      else if (line.startsWith("branch refs/heads/") && path) paths.set(line.slice("branch refs/heads/".length), path);
    }
    const head = await git(repo, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
    for (const branch of lines(refs.stdout)) {
      const at = paths.get(branch) ?? null;
      const status = at && existsSync(at) ? await git(at, ["status", "--porcelain"]) : null;
      const thread = threads.find((t) => t.worktree?.branch === branch && samePath(t.worktree.repo, repo));
      found.push({
        repo,
        branch,
        path: at,
        threadId: thread?.id ?? null,
        changes: status?.ok ? lines(status.stdout).length : 0,
        unmerged: await unmergedCount(repo, null, branch),
        repoBranch: head.ok ? head.stdout.trim() : null,
      });
    }
  }
  return found;
}

/**
 * Removes a worktree whose thread is gone, uncommitted changes included, and
 * with `deleteBranch` its branch too. Only Mugen's own branches and folders.
 */
export async function discardWorktree(
  repo: string,
  branch: string,
  deleteBranch: boolean,
  threads: { id: string; worktree?: ThreadWorktree | null }[],
): Promise<string> {
  if (!branch.startsWith("mugen/")) throw new Error("Only branches Mugen made (mugen/...) can be removed here.");
  const entry = (await listWorktrees([repo], threads)).find((w) => w.branch === branch);
  if (!entry) throw new Error(`Branch ${branch} was not found in ${repo}.`);
  if (entry.threadId) throw new Error("A thread still works on this branch. Delete the thread instead.");
  const done: string[] = [];
  if (entry.path) {
    const inside = relative(realPath(join(DATA_DIR, "worktrees")), realPath(entry.path));
    if (!inside || inside.startsWith("..") || isAbsolute(inside)) {
      throw new Error(`${entry.path} is not in Mugen's worktree folder, so Mugen leaves it alone.`);
    }
    const removed = await git(repo, ["worktree", "remove", "--force", entry.path], 60_000);
    if (!removed.ok) throw new Error(`git worktree remove failed: ${output(removed)}`);
    done.push("worktree removed");
  }
  if (deleteBranch) {
    const deleted = await git(repo, ["branch", "-D", branch]);
    if (!deleted.ok) throw new Error(`git branch -D failed: ${output(deleted)}`);
    done.push("branch deleted");
  }
  return `${branch}: ${done.join(", ") || "nothing to do"}.`;
}
