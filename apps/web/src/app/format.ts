export function folderName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

/** Two-letter tag for a project, shown next to its threads. */
export function initials(name: string): string {
  const words = name.split(/[-_\s.]+/).filter(Boolean);
  const letters = words.length > 1 ? words[0][0] + words[1][0] : name.slice(0, 2);
  return letters.toUpperCase();
}

export function relativeTime(iso: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 60) return "now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h`;
  const d = Math.round(h / 24);
  if (d < 30) return `${d}d`;
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** A thread's time in the sidebar: "5m" or, as a clock, "14:32" today and "8 Dec" before. */
export function threadTime(iso: string, format: "relative" | "clock", now = Date.now()): string {
  if (format === "relative") return relativeTime(iso, now);
  const date = new Date(iso);
  const today = new Date(now).toDateString() === date.toDateString();
  return today
    ? date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })
    : date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function toolSummary(input: unknown): string {
  if (!input || typeof input !== "object") return "";
  const o = input as Record<string, unknown>;
  const v = o.command ?? o.file_path ?? o.path ?? o.pattern ?? o.url ?? o.query ?? o.description;
  return typeof v === "string" ? v : "";
}

export function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}\n… (${text.length - max} more characters)` : text;
}

/** Paths inside the project are shown relative to it. */
export function relativePaths(text: string, cwd: string): string {
  const parts = cwd.split(/[\\/]+/).filter(Boolean);
  if (parts.length === 0) return text;
  // Either slash style, any case (Windows paths).
  const pattern = parts.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[\\\\/]");
  return text.replace(new RegExp(`/?${pattern}[\\\\/]?`, "gi"), "");
}

/** The project a thread belongs to: its repository, also when it works in its own worktree. */
export function threadProject(t: { cwd: string; worktree?: { repo: string } | null }): string {
  return folderName(t.worktree?.repo ?? t.cwd);
}
