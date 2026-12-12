import { useSyncExternalStore } from "react";

// Unsaved edits made in the Files tab, by folder and file. They live in memory
// for as long as the page is open, so they survive going back to the tree,
// switching threads and closing the tab; a reload drops them.

export type Draft = {
  /** The editor's text (lines joined with \n). */
  doc: string;
  /** The file's text when it was read or last saved, as on disk. */
  base: string;
  /** The version `base` was read or saved at, for file.write. */
  version: string;
};

const drafts = new Map<string, Draft>();
const listeners = new Set<() => void>();
let stamp = 0;

const key = (cwd: string, path: string) => `${cwd}\n${path}`;

export function getDraft(cwd: string, path: string): Draft | undefined {
  return drafts.get(key(cwd, path));
}

/** Keeps a draft, or drops it with null. */
export function setDraft(cwd: string, path: string, draft: Draft | null) {
  const k = key(cwd, path);
  if (draft) drafts.set(k, draft);
  else if (!drafts.delete(k)) return;
  stamp++;
  for (const l of listeners) l();
}

/** The files of a folder that have unsaved edits. */
export function draftPaths(cwd: string): string[] {
  const prefix = `${cwd}\n`;
  return [...drafts.keys()].filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length));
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
