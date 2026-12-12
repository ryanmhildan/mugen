import { useSyncExternalStore } from "react";

// Unsaved edits made in the Files tab, by folder and file. They survive going
// back to the tree, switching threads, closing the tab, a reload and a restart:
// each is kept in localStorage as `mugen.draft.<folder>\n<file>`, written at
// most twice a second while typing and once more when the page goes away. A
// draft the storage has no room for stays in memory only (draftKept says so).
// Drafts not edited for 30 days are dropped when the page loads.

export type Draft = {
  /** The editor's text (lines joined with \n). */
  doc: string;
  /** The file's text when it was read or last saved, as on disk. */
  base: string;
  /** The version `base` was read or saved at, for file.write. */
  version: string;
};

/** The part of localStorage that drafts use, so tests can hand in their own. */
export type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

const PREFIX = "mugen.draft.";
const MAX_AGE = 30 * 24 * 60 * 60 * 1000;
const WRITE_DELAY = 500;

const drafts = new Map<string, Draft>();
/** Drafts the storage refused (too large for the room left). */
const unkept = new Set<string>();
/** Drafts changed since they were last written. */
const due = new Set<string>();
const listeners = new Set<() => void>();
let storage: DraftStorage | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
let stamp = 0;

const key = (cwd: string, path: string) => `${cwd}\n${path}`;

function notify() {
  stamp++;
  for (const l of listeners) l();
}

export function getDraft(cwd: string, path: string): Draft | undefined {
  return drafts.get(key(cwd, path));
}

/** Keeps a draft, or drops it with null. */
export function setDraft(cwd: string, path: string, draft: Draft | null) {
  const k = key(cwd, path);
  if (draft) {
    drafts.set(k, draft);
    due.add(k);
    if (storage && timer === undefined) timer = setTimeout(flushDrafts, WRITE_DELAY);
  } else {
    if (!drafts.delete(k)) return;
    due.delete(k);
    unkept.delete(k);
    forget(k);
  }
  notify();
}

/** Whether a draft will still be there after Mugen restarts. */
export function draftKept(cwd: string, path: string): boolean {
  return storage !== null && !unkept.has(key(cwd, path));
}

/** The files of a folder that have unsaved edits. */
export function draftPaths(cwd: string): string[] {
  const prefix = `${cwd}\n`;
  return [...drafts.keys()].filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length));
}

/** Whether `path` is `at` or inside the folder `at`. */
export const underPath = (path: string, at: string) => path === at || path.startsWith(`${at}/`);

/** Moves the drafts of a renamed file, or of everything in a renamed folder. */
export function moveDrafts(cwd: string, from: string, to: string) {
  for (const path of draftPaths(cwd).filter((p) => underPath(p, from))) {
    const draft = getDraft(cwd, path)!;
    setDraft(cwd, path, null);
    setDraft(cwd, to + path.slice(from.length), draft);
  }
}

/** Drops the drafts of a deleted file, or of everything in a deleted folder. */
export function dropDrafts(cwd: string, at: string) {
  for (const path of draftPaths(cwd).filter((p) => underPath(p, at))) setDraft(cwd, path, null);
}

/** Writes the drafts changed since the last write. */
export function flushDrafts() {
  clearTimeout(timer);
  timer = undefined;
  if (!storage) return;
  let changed = false;
  for (const k of due) {
    const d = drafts.get(k);
    if (!d) continue;
    const was = unkept.has(k);
    try {
      storage.setItem(PREFIX + k, JSON.stringify({ ...d, at: Date.now() }));
      unkept.delete(k);
    } catch {
      // No room left: keep it in memory, and leave no older copy to come back after a restart.
      unkept.add(k);
      forget(k);
    }
    if (was !== unkept.has(k)) changed = true;
  }
  due.clear();
  if (changed) notify();
}

function forget(k: string) {
  try {
    storage?.removeItem(PREFIX + k);
  } catch {
    // Storage that can't be reached has nothing to remove.
  }
}

/** Reads a stored draft; null when it is malformed or older than 30 days. */
export function parseStoredDraft(raw: string | null, now: number): Draft | null {
  try {
    const v = JSON.parse(raw ?? "null") as Record<string, unknown> | null;
    if (!v || typeof v.doc !== "string" || typeof v.base !== "string" || typeof v.version !== "string") return null;
    if (typeof v.at !== "number" || now - v.at > MAX_AGE) return null;
    return { doc: v.doc, base: v.base, version: v.version };
  } catch {
    return null;
  }
}

/** Starts over from the drafts kept in `from` (null keeps them in memory only), dropping stale ones. */
export function loadDrafts(from: DraftStorage | null, now = Date.now()) {
  clearTimeout(timer);
  timer = undefined;
  storage = from;
  drafts.clear();
  unkept.clear();
  due.clear();
  if (from) {
    const keys: string[] = [];
    for (let i = 0; i < from.length; i++) {
      const k = from.key(i);
      if (k?.startsWith(PREFIX)) keys.push(k);
    }
    for (const k of keys) {
      const d = parseStoredDraft(from.getItem(k), now);
      if (d) drafts.set(k.slice(PREFIX.length), d);
      else from.removeItem(k);
    }
  }
  notify();
}

if (typeof window !== "undefined") {
  try {
    loadDrafts(window.localStorage);
  } catch {
    // Storage turned off: drafts last as long as the page.
    loadDrafts(null);
  }
  window.addEventListener("pagehide", flushDrafts);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushDrafts();
  });
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

/** Re-renders when any draft changes; read drafts with getDraft and draftPaths. */
export function useDrafts(): number {
  return useSyncExternalStore(subscribe, () => stamp);
}

/** The line ending a file uses: CRLF when it has any, else LF. */
export function eolOf(text: string): "\r\n" | "\n" {
  return text.includes("\r\n") ? "\r\n" : "\n";
}

/** Whether two texts are the same apart from line endings (the editor joins lines with \n). */
export function sameText(a: string, b: string): boolean {
  return a.replace(/\r\n/g, "\n") === b.replace(/\r\n/g, "\n");
}

/** The editor's text with the file's own line endings, to save. */
export function withEol(doc: string, eol: "\r\n" | "\n"): string {
  return eol === "\n" ? doc : doc.replace(/\r?\n/g, eol);
}
