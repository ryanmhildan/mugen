// The Files panel's tree, built from the flat list of paths the server sends.

export interface TreeDir {
  name: string;
  path: string;
  dirs: TreeDir[];
  files: { name: string; path: string }[];
}

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });

/**
 * Folders first, then files, each sorted by name the way a file manager does.
 * `folders` adds folders the list can't show, such as empty ones just made.
 */
export function buildTree(paths: string[], folders: Iterable<string> = []): TreeDir {
  const root: TreeDir = { name: "", path: "", dirs: [], files: [] };
  const dirs = new Map<string, TreeDir>([["", root]]);
  const dirOf = (path: string): TreeDir => {
    const hit = dirs.get(path);
    if (hit) return hit;
    const cut = path.lastIndexOf("/");
    const parent = dirOf(cut < 0 ? "" : path.slice(0, cut));
    const dir: TreeDir = { name: path.slice(cut + 1), path, dirs: [], files: [] };
    parent.dirs.push(dir);
    dirs.set(path, dir);
    return dir;
  };
  for (const raw of paths) {
    const path = raw.replace(/\\/g, "/");
    const cut = path.lastIndexOf("/");
    dirOf(cut < 0 ? "" : path.slice(0, cut)).files.push({ name: path.slice(cut + 1), path });
  }
  for (const folder of folders) if (folder) dirOf(folder);
  for (const dir of dirs.values()) {
    dir.dirs.sort(byName);
    dir.files.sort(byName);
  }
  return root;
}

/** Paths whose name or folder contains every word of the query, names first. */
export function filterFiles(paths: string[], query: string, limit = 200): string[] {
  const words = query.toLowerCase().replace(/\\/g, "/").split(/\s+/).filter(Boolean);
  const scored: { path: string; score: number }[] = [];
  for (const path of paths) {
    const lower = path.toLowerCase();
    if (!words.every((w) => lower.includes(w))) continue;
    const name = lower.slice(lower.lastIndexOf("/") + 1);
    const score = words.every((w) => name.includes(w)) ? (name.startsWith(words[0]) ? 0 : 1) : 2;
    scored.push({ path, score });
  }
  scored.sort((a, b) => a.score - b.score || a.path.length - b.path.length || a.path.localeCompare(b.path));
  return scored.slice(0, limit).map((s) => s.path);
}
