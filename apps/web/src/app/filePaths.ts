// Paths the transcript mentions, turned into files of the thread's folder so
// a click can open them in the Files tab. Agents write them every which way:
// absolute (`D:\repo\src\a.ts`, `/C:/repo/src/a.ts` from agy), relative
// (`./src/a.ts`), with a line (`a.ts:12`, `a.ts:12:4`, `a.ts#L12`) or as a
// markdown link's address.

export interface FileRef {
  /** Relative to the thread's folder, with forward slashes. */
  path: string;
  line?: number;
}

const slashes = (p: string) => p.replace(/\\/g, "/").replace(/\/{2,}/g, "/");
const trimEnd = (p: string) => (p.length > 1 ? p.replace(/\/+$/, "") : p);

/**
 * A mentioned path as a file inside `cwd`, or null when it points outside
 * it, at the folder itself, or isn't a path at all (a web address, `../x`).
 */
export function folderPath(raw: string, cwd: string): FileRef | null {
  let text = raw.trim().replace(/^[`'"<(]+/, "").replace(/[`'">.,;)\]]+$/, "");
  if (/^file:\/\//i.test(text)) text = text.replace(/^file:\/\/(localhost)?/i, "");
  else if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text) || /^(mailto|data|javascript):/i.test(text)) return null;
  try {
    text = decodeURI(text);
  } catch {
    // Not encoded after all.
  }
  text = text.replace(/[.,;)\]]+$/, "");

  let line: number | undefined;
  const at = text.match(/(?:#L(\d+)(?:-L?\d+)?|:(\d+)(?:[:-]\d+)?)$/);
  if (at) {
    line = Number(at[1] ?? at[2]);
    text = text.slice(0, at.index);
  }
  if (!text || text.includes("\n")) return null;

  let path = slashes(text);
  if (/^\/[A-Za-z]:\//.test(path)) path = path.slice(1); // agy's /C:/...
  const absolute = /^[A-Za-z]:\//.test(path) || path.startsWith("/");
  if (absolute) {
    const root = trimEnd(slashes(cwd.trim()));
    if (!root) return null;
    // Drive paths are Windows: compare without case.
    const windows = /^[A-Za-z]:/.test(root);
    const same = (a: string, b: string) => (windows ? a.toLowerCase() === b.toLowerCase() : a === b);
    const prefix = root.endsWith("/") ? root : `${root}/`;
    if (path.length <= prefix.length || !same(path.slice(0, prefix.length), prefix)) return null;
    path = path.slice(prefix.length);
  }

  path = trimEnd(path.replace(/^(\.\/)+/, ""));
  const parts = path.split("/");
  if (!path || parts.some((p) => p === "" || p === "." || p === ".." || p === "~")) return null;
  return line && line > 0 ? { path, line } : { path };
}

/** The folder's files, for checking what a bit of text names. */
export interface FileIndex {
  /** Lowercased path → the path as listed. */
  paths: Map<string, string>;
  /** Lowercased file name → every path with that name. */
  names: Map<string, string[]>;
}

export function fileIndex(files: readonly string[]): FileIndex {
  const paths = new Map<string, string>();
  const names = new Map<string, string[]>();
  for (const file of files) {
    paths.set(file.toLowerCase(), file);
    const name = file.slice(file.lastIndexOf("/") + 1).toLowerCase();
    const list = names.get(name);
    if (list) list.push(file);
    else names.set(name, [file]);
  }
  return { paths, names };
}

/**
 * The file a bit of inline code names, when it is one of the folder's files:
 * a path (any of the forms above), or a bare file name that only one file has.
 * Inline code is often not a path at all (`state.tabs`, `v0.6.0`), so only
 * listed files count.
 */
export function mentionedFile(text: string, cwd: string, index: FileIndex): FileRef | null {
  if (text.length > 300 || /\s/.test(text.trim())) return null;
  const ref = folderPath(text, cwd);
  if (!ref) return null;
  const key = ref.path.toLowerCase();
  const listed = index.paths.get(key) ?? (key.includes("/") ? undefined : onlyOne(index.names.get(key)));
  return listed ? { ...ref, path: listed } : null;
}

const onlyOne = (list: string[] | undefined) => (list?.length === 1 ? list[0] : undefined);

/** A link's address in the transcript: a web page, a local one (for the Browser tab), or a path. */
export type LinkTarget = { kind: "web"; url: string } | { kind: "local"; url: string } | { kind: "file"; ref: FileRef } | null;

export function linkTarget(href: string | undefined, cwd: string): LinkTarget {
  if (!href) return null;
  if (/^https?:\/\//i.test(href)) {
    const local = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)(:\d+)?(\/|$)/i.test(href);
    return local ? { kind: "local", url: href.replace("0.0.0.0", "localhost") } : { kind: "web", url: href };
  }
  if (/^mailto:/i.test(href)) return { kind: "web", url: href };
  if (href.startsWith("#")) return null;
  const ref = folderPath(href, cwd);
  return ref ? { kind: "file", ref } : null;
}

/**
 * A path git lists, which is relative to the repository's root, as a path in
 * the thread's folder (`prefix` is where that folder sits in the repository,
 * e.g. "apps/web/"), or null when the file is elsewhere in the repository.
 */
export function gitPathInFolder(path: string, prefix: string | undefined): string | null {
  if (!prefix) return path;
  return path.startsWith(prefix) && path.length > prefix.length ? path.slice(prefix.length) : null;
}
