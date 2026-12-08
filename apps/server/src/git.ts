import { existsSync, readFileSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";
import type { FileDiff, GitFile, GitStatus } from "@mugen/contracts";
import { run } from "./providers/cli.ts";

// Git for a thread's folder, through the user's own `git`.

const MAX_FILE = 300_000;

export const git = (cwd: string, args: string[], timeoutMs?: number) =>
  run("git", ["-C", cwd, "-c", "core.quotepath=false", ...args], timeoutMs);

export async function gitStatus(threadId: string, cwd: string): Promise<GitStatus> {
  const empty: GitStatus = { threadId, repo: false, branch: null, ahead: 0, behind: 0, files: [] };
  const result = await git(cwd, ["status", "--porcelain=v1", "--branch", "-z", "--untracked-files=all"]);
  if (result.notFound) throw new Error("git was not found. Install Git to see changes here.");
  if (!result.ok) return empty;

  const entries = result.stdout.split("\0").filter(Boolean);
  const status: GitStatus = { ...empty, repo: true };
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (entry.startsWith("## ")) {
      const head = entry.slice(3);
      // "main...origin/main [ahead 1, behind 2]" or "No commits yet on main"
      status.branch = head.replace(/^No commits yet on /, "").split("...")[0].split(" ")[0] || null;
      status.ahead = Number(head.match(/ahead (\d+)/)?.[1] ?? 0);
      status.behind = Number(head.match(/behind (\d+)/)?.[1] ?? 0);
      continue;
    }
    const code = entry.slice(0, 2);
    status.files.push({ path: entry.slice(3), code } satisfies GitFile);
    // A rename or copy is followed by its old path.
    if (code[0] === "R" || code[0] === "C") i++;
  }
  return status;
}

const looksBinary = (text: string) => text.includes("\0");

/** The last commit's version of a file against the one on disk. */
export async function gitFileDiff(cwd: string, path: string): Promise<{ diff: FileDiff | null; note?: string }> {
  const full = resolve(cwd, path);
  const rel = relative(cwd, full);
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) throw new Error("That file is outside the thread's folder.");

  const before = await git(cwd, ["show", `HEAD:${rel.replace(/\\/g, "/")}`]);
  const oldText = before.ok ? before.stdout : null;
  let newText = "";
  if (existsSync(full)) {
    if (statSync(full).size > MAX_FILE) return { diff: null, note: "This file is too large to show here." };
    newText = readFileSync(full, "utf8");
  }
  if ((oldText && looksBinary(oldText)) || looksBinary(newText)) return { diff: null, note: "Binary file." };
  if (oldText && oldText.length > MAX_FILE) return { diff: null, note: "This file is too large to show here." };
  return { diff: { path: rel, oldText, newText } };
}

/** Stages everything in the folder and commits it. */
export async function gitCommit(cwd: string, message: string): Promise<string> {
  const text = message.trim();
  if (!text) throw new Error("Write a commit message first.");
  const add = await git(cwd, ["add", "-A"]);
  if (!add.ok) throw new Error(`git add failed: ${(add.stderr || add.stdout).trim()}`);
  const commit = await git(cwd, ["commit", "-m", text], 60_000);
  if (!commit.ok) {
    const out = (commit.stdout + commit.stderr).trim();
    throw new Error(/nothing to commit/i.test(out) ? "Nothing to commit." : `git commit failed: ${out.split("\n").slice(-3).join(" ")}`);
  }
  return commit.stdout.split("\n")[0].trim();
}
