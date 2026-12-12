import { createHash } from "node:crypto";
import { readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { git } from "./git.ts";

// The files of a thread's folder, for @-mentions in the composer. In a git
// repository the list is git's own (tracked and untracked, without ignored
// files); elsewhere the folder is walked, skipping build and dependency
// folders. Lists are kept for a few seconds, as every keystroke asks again.

const TTL_MS = 10_000;
const MAX_FILES = 50_000;
const SKIP = new Set([".git", "node_modules", "dist", "out", "build", ".next", "target", ".venv", "venv", "__pycache__", ".cache"]);

const cache = new Map<string, { at: number; files: Promise<string[]> }>();

/** Files under `dir`, as paths relative to it with forward slashes. */
export function walkFiles(dir: string, max = MAX_FILES): string[] {
  const found: string[] = [];
  const visit = (rel: string, depth: number) => {
    if (found.length >= max || depth > 12) return;
    let entries;
    try {
      entries = readdirSync(join(dir, rel), { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (found.length >= max) return;
      const path = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (!SKIP.has(entry.name)) visit(path, depth + 1);
      } else if (entry.isFile()) {
        found.push(path);
      }
    }
  };
  visit("", 0);
  return found;
}

async function loadFiles(cwd: string): Promise<string[]> {
  // Run in cwd, git lists the files below it, relative to it.
  const listed = await git(cwd, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], 20_000);
  if (listed.ok) {
    return [...new Set(listed.stdout.split("\0").filter(Boolean))].slice(0, MAX_FILES);
  }
  return walkFiles(cwd);
}

/** The files of a folder, from the cache when it is fresh. */
export function folderFiles(cwd: string): Promise<string[]> {
  if (!statSync(cwd, { throwIfNoEntry: false })?.isDirectory()) return Promise.reject(new Error(`${cwd} is not a folder.`));
  const hit = cache.get(cwd);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.files;
  const files = loadFiles(cwd);
  cache.set(cwd, { at: Date.now(), files });
  files.catch(() => cache.delete(cwd));
  return files;
}

const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const depth = (path: string) => path.split("/").length;

/** Whether the letters of `query` appear in `text` in order. */
function subsequence(query: string, text: string): boolean {
  let i = 0;
  for (const ch of text) if (ch === query[i] && ++i === query.length) return true;
  return query.length === 0;
}

/**
 * The best matches for what the user typed after @: a file name match before
 * a path match before letters in order; then shallower and shorter paths.
 */
export function rankFiles(files: string[], query: string, limit = 20): string[] {
  const q = query.trim().toLowerCase().replace(/\\/g, "/");
  const scored: { path: string; score: number }[] = [];
  for (const path of files) {
    const lower = path.toLowerCase();
    const base = baseName(lower);
    let score: number;
    if (!q) score = 0;
    else if (base === q) score = 0;
    else if (base.startsWith(q)) score = 1;
    else if (base.includes(q)) score = 2;
    else if (lower.includes(q)) score = 3;
    else if (subsequence(q, lower)) score = 4;
    else continue;
    scored.push({ path, score });
  }
  scored.sort(
    (a, b) => a.score - b.score || depth(a.path) - depth(b.path) || a.path.length - b.path.length || a.path.localeCompare(b.path),
  );
  return scored.slice(0, limit).map((s) => s.path);
}

/** The largest file the Files panel shows. */
export const MAX_VIEW_BYTES = 1_000_000;

/**
 * A file of the folder as text, for the Files panel: only inside `cwd`
 * (links that lead out of it included), not too large and not binary.
 */
export function readFolderFile(cwd: string, path: string): { text: string | null; note?: string; version?: string; readOnly?: string } {
  const found = folderFile(cwd, path);
  if (!found) return { text: null, note: "This file no longer exists." };
  const stat = statSync(found.full);
  if (!stat.isFile()) return { text: null, note: "Not a file." };
  if (stat.size > MAX_VIEW_BYTES) return { text: null, note: "This file is too large to show here." };
  const bytes = readFileSync(found.full);
  if (bytes.includes(0)) return { text: null, note: "Binary file." };
  const text = bytes.toString("utf8");
  if (!isUtf8(bytes, text)) return { text, version: versionOf(bytes), readOnly: "This file isn't UTF-8 text, so it can't be edited here." };
  return { text, version: versionOf(bytes) };
}

/**
 * Saves a file edited in the Files panel, in place. Only a text file that
 * already exists inside `cwd` (by its real path), outside `.git`, that is
 * UTF-8 now and stays under the size the panel shows. With `version`, a file
 * whose bytes changed since that version was read is left alone (`conflict`).
 */
export function writeFolderFile(cwd: string, path: string, text: string, version?: string): { version: string } | { conflict: true } {
  const found = folderFile(cwd, path);
  if (!found) throw new Error("This file no longer exists.");
  if (found.rel.split(sep).includes(".git")) throw new Error("Mugen doesn't edit files inside .git.");
  const stat = statSync(found.full);
  if (!stat.isFile()) throw new Error("Not a file.");
  if (stat.size > MAX_VIEW_BYTES) throw new Error("This file is too large to edit here.");
  const bytes = Buffer.from(text, "utf8");
  if (bytes.length > MAX_VIEW_BYTES) throw new Error("This text is too large to save from here.");
  if (bytes.includes(0)) throw new Error("Text with NUL characters can't be saved here.");
  const current = readFileSync(found.full);
  if (current.includes(0) || !isUtf8(current, current.toString("utf8"))) throw new Error("This file isn't UTF-8 text, so Mugen won't change it.");
  if (version !== undefined && versionOf(current) !== version) return { conflict: true };
  writeFileSync(found.full, bytes);
  return { version: versionOf(bytes) };
}

/** A file's real path when it exists inside `cwd` (links that lead out of it refused); null when it doesn't exist. */
function folderFile(cwd: string, path: string): { full: string; rel: string } | null {
  const root = realpathSync.native(cwd);
  let full: string;
  try {
    full = realpathSync.native(resolve(cwd, path));
  } catch {
    return null;
  }
  const rel = relative(root, full);
  if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw new Error("That file is outside the thread's folder.");
  return { full, rel };
}

/** Names a file's bytes, so a save can tell whether the file changed since it was read. */
function versionOf(bytes: Buffer): string {
  return createHash("sha1").update(bytes).digest("hex").slice(0, 16);
}

/** Whether the bytes are UTF-8: decoding and encoding again gives them back. */
function isUtf8(bytes: Buffer, text: string): boolean {
  return Buffer.from(text, "utf8").equals(bytes);
}
