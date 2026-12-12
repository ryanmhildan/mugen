import { spawn } from "node:child_process";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import type { GrepMatch } from "@mugen/contracts";
import { folderFiles, MAX_VIEW_BYTES } from "./files.ts";
import { git } from "./git.ts";
import { childEnv } from "./providers/cli.ts";

// Find in files, for the Files panel: the lines of a folder's files that
// contain some text. In a git repository `git grep` searches tracked and
// untracked files below the folder (ignored ones left out, binary files
// skipped); elsewhere the files @-mentions list are read one by one. Either
// way the answer stops at MAX_MATCHES lines and after TIMEOUT_MS.

export const MAX_MATCHES = 500;
const MAX_QUERY = 200;
const MAX_TEXT = 200;
const BEFORE_MATCH = 40;
const TIMEOUT_MS = 10_000;

export type GrepResult = { matches: GrepMatch[]; truncated: boolean; error?: string };

/** A pattern that finds `query` as plain text. */
export function textPattern(query: string, matchCase: boolean): RegExp {
  return new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), matchCase ? "gu" : "giu");
}

/** A line as the results show it: without indentation, cut around the first match when long, with every match marked. */
export function matchLine(line: string, pattern: RegExp): Pick<GrepMatch, "text" | "ranges"> {
  const found: [number, number][] = [];
  for (const m of line.matchAll(pattern)) if (m[0]) found.push([m.index, m.index + m[0].length]);
  const indent = line.length - line.trimStart().length;
  let start = indent;
  let end = line.length;
  if (end - start > MAX_TEXT) {
    start = Math.max(indent, (found[0]?.[0] ?? indent) - BEFORE_MATCH);
    end = Math.min(line.length, start + MAX_TEXT);
  }
  const lead = start > indent ? "…" : "";
  const shift = lead.length - start;
  const ranges = found
    .filter(([a, b]) => a < end && b > start)
    .map(([a, b]): [number, number] => [Math.max(a, start) + shift, Math.min(b, end) + shift]);
  return { text: lead + line.slice(start, end) + (end < line.length ? "…" : ""), ranges };
}

/** Lines of `cwd`'s files that contain `query`. */
export async function grepFolder(cwd: string, query: string, matchCase: boolean, signal?: AbortSignal): Promise<GrepResult> {
  if (!(await stat(cwd).catch(() => null))?.isDirectory()) throw new Error(`${cwd} is not a folder.`);
  const q = query.slice(0, MAX_QUERY);
  if (!q.trim()) return { matches: [], truncated: false };
  const pattern = textPattern(q, matchCase);
  const repo = await git(cwd, ["rev-parse", "--is-inside-work-tree"]);
  if (repo.ok && repo.stdout.trim() === "true") return gitGrep(cwd, q, matchCase, pattern, signal);
  return walkGrep(cwd, pattern, signal);
}

/** Splits `git grep -n -z` output (`path\0line\0text\n`) into matches; the last, unfinished record is left in `rest`. */
export function parseGitGrep(chunk: string, pattern: RegExp): { matches: GrepMatch[]; rest: string } {
  const matches: GrepMatch[] = [];
  let from = 0;
  for (let nl = chunk.indexOf("\n"); nl !== -1; nl = chunk.indexOf("\n", from)) {
    const record = chunk.slice(from, nl);
    from = nl + 1;
    const a = record.indexOf("\0");
    const b = record.indexOf("\0", a + 1);
    if (a === -1 || b === -1) continue;
    const line = Number(record.slice(a + 1, b));
    if (!Number.isInteger(line)) continue;
    matches.push({ path: record.slice(0, a), line, ...matchLine(record.slice(b + 1).replace(/\r$/, ""), pattern) });
  }
  return { matches, rest: chunk.slice(from) };
}

function gitGrep(cwd: string, query: string, matchCase: boolean, pattern: RegExp, signal?: AbortSignal): Promise<GrepResult> {
  const args = ["-C", cwd, "-c", "core.quotepath=false", "grep", "-n", "-z", "-I", "--untracked", "--no-color", "-F"];
  if (!matchCase) args.push("-i");
  // Run in cwd, git searches the files below it and names them relative to it.
  args.push("-e", query, "--", ".");
  return new Promise((resolve) => {
    const child = spawn("git", args, { windowsHide: true, env: childEnv(), signal });
    const matches: GrepMatch[] = [];
    let rest = "";
    let stderr = "";
    let done = false;
    const finish = (result: GrepResult) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (child.exitCode === null) child.kill();
      resolve(result);
    };
    const timer = setTimeout(
      () => finish({ matches, truncated: true, error: "The search took too long. These are the lines found until then." }),
      TIMEOUT_MS,
    );
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (data: string) => {
      const parsed = parseGitGrep(rest + data, pattern);
      rest = parsed.rest;
      for (const m of parsed.matches) {
        if (matches.length === MAX_MATCHES) return finish({ matches, truncated: true });
        matches.push(m);
      }
    });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (data: string) => (stderr += data));
    child.on("error", (err) => finish({ matches, truncated: false, error: err.message }));
    // 1 means no line matched.
    child.on("close", (code) => {
      const last = parseGitGrep(`${rest}\n`, pattern).matches;
      const truncated = last.length > MAX_MATCHES - matches.length;
      matches.push(...last.slice(0, MAX_MATCHES - matches.length));
      finish(code === 0 || code === 1 ? { matches, truncated } : { matches, truncated, error: stderr.trim() || `git grep ended with ${code}.` });
    });
  });
}

async function walkGrep(cwd: string, pattern: RegExp, signal?: AbortSignal): Promise<GrepResult> {
  const files = await folderFiles(cwd);
  const deadline = Date.now() + TIMEOUT_MS;
  const matches: GrepMatch[] = [];
  for (const path of files) {
    if (signal?.aborted) return { matches, truncated: true };
    if (Date.now() > deadline) return { matches, truncated: true, error: "The search took too long. These are the lines found until then." };
    let bytes: Buffer;
    try {
      const info = await stat(join(cwd, path));
      if (!info.isFile() || info.size > MAX_VIEW_BYTES) continue;
      bytes = await readFile(join(cwd, path));
    } catch {
      continue;
    }
    if (bytes.includes(0)) continue;
    const lines = bytes.toString("utf8").split("\n");
    for (let i = 0; i < lines.length; i++) {
      const found = matchLine(lines[i].replace(/\r$/, ""), pattern);
      if (!found.ranges.length) continue;
      if (matches.length === MAX_MATCHES) return { matches, truncated: true };
      matches.push({ path, line: i + 1, ...found });
    }
  }
  return { matches, truncated: false };
}
