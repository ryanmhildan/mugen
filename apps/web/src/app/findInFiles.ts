import type { GrepMatch } from "@mugen/contracts";

// Helpers for the Files tab's search inside files (files.grep).

/** The shortest text that is searched; anything shorter finds too much to be useful. */
export const MIN_QUERY = 2;

/** Matches grouped by file, keeping the order they came in. */
export function groupMatches(matches: GrepMatch[]): { path: string; matches: GrepMatch[] }[] {
  const groups = new Map<string, GrepMatch[]>();
  for (const m of matches) {
    const group = groups.get(m.path);
    if (group) group.push(m);
    else groups.set(m.path, [m]);
  }
  return [...groups].map(([path, list]) => ({ path, matches: list }));
}

/** `text` in pieces, with the found ones marked; ranges outside the text or overlapping are skipped. */
export function markRanges(text: string, ranges: [number, number][]): { text: string; mark: boolean }[] {
  const pieces: { text: string; mark: boolean }[] = [];
  let at = 0;
  for (const [start, end] of [...ranges].sort((a, b) => a[0] - b[0])) {
    if (start < at || end <= start || end > text.length) continue;
    if (start > at) pieces.push({ text: text.slice(at, start), mark: false });
    pieces.push({ text: text.slice(start, end), mark: true });
    at = end;
  }
  if (at < text.length) pieces.push({ text: text.slice(at), mark: false });
  return pieces;
}

/** "3 lines in 2 files", or "500+ lines…" when the server stopped early. */
export function foundSummary(lines: number, files: number, truncated: boolean): string {
  const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
  return `${truncated ? `${lines}+ lines` : count(lines, "line")} in ${count(files, "file")}`;
}
