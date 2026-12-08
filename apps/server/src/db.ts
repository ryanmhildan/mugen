import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type {
  Effort,
  Flow,
  PermissionMode,
  ProviderId,
  StoredEvent,
  Thread,
  ThreadEvent,
  ThreadWorktree,
} from "@mugen/contracts";

export const DATA_DIR = process.env.MUGEN_HOME ?? join(homedir(), ".mugen");
mkdirSync(DATA_DIR, { recursive: true });

const db = new DatabaseSync(join(DATA_DIR, "mugen.db"));
db.exec(`
  PRAGMA busy_timeout = 5000;
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS threads (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    provider TEXT NOT NULL,
    model TEXT NOT NULL,
    cwd TEXT NOT NULL,
    permission_mode TEXT NOT NULL,
    provider_session_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS events (
    thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
    seq INTEGER NOT NULL,
    at TEXT NOT NULL,
    payload TEXT NOT NULL,
    PRIMARY KEY (thread_id, seq)
  );
  PRAGMA foreign_keys = ON;
`);

// Columns added after the first release. SQLite has no ADD COLUMN IF NOT EXISTS.
const threadColumns = new Set(
  (db.prepare("PRAGMA table_info(threads)").all() as { name: string }[]).map((c) => c.name),
);
if (!threadColumns.has("effort")) {
  db.exec("ALTER TABLE threads ADD COLUMN effort TEXT NOT NULL DEFAULT 'medium'");
}
if (!threadColumns.has("flow")) {
  db.exec("ALTER TABLE threads ADD COLUMN flow TEXT");
}
if (!threadColumns.has("imported_from")) {
  db.exec("ALTER TABLE threads ADD COLUMN imported_from TEXT");
}
if (!threadColumns.has("archived_at")) {
  db.exec("ALTER TABLE threads ADD COLUMN archived_at TEXT");
}
if (!threadColumns.has("worktree")) {
  db.exec("ALTER TABLE threads ADD COLUMN worktree TEXT");
}

// Every provider session a thread has held. A thread forgets its session when it
// switches provider, but that session (and the Claude Code file it wrote) still
// belongs to the thread, so the importer must not offer it again.
db.exec(`
  CREATE TABLE IF NOT EXISTS thread_sessions (
    session_id TEXT PRIMARY KEY,
    thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE
  );
  INSERT OR IGNORE INTO thread_sessions (session_id, thread_id)
    SELECT provider_session_id, id FROM threads WHERE provider_session_id IS NOT NULL;
  INSERT OR IGNORE INTO thread_sessions (session_id, thread_id)
    SELECT imported_from, id FROM threads WHERE imported_from IS NOT NULL;
`);

function rememberSession(threadId: string, sessionId: string | null): void {
  if (!sessionId) return;
  db.prepare("INSERT OR IGNORE INTO thread_sessions (session_id, thread_id) VALUES (?, ?)").run(sessionId, threadId);
}

// Repositories Mugen made worktrees in, so Settings can list branches that
// outlived their thread.
db.exec(`
  CREATE TABLE IF NOT EXISTS worktree_repos (repo TEXT PRIMARY KEY);
  INSERT OR IGNORE INTO worktree_repos (repo)
    SELECT json_extract(worktree, '$.repo') FROM threads WHERE worktree IS NOT NULL;
`);

export function rememberWorktreeRepo(repo: string): void {
  db.prepare("INSERT OR IGNORE INTO worktree_repos (repo) VALUES (?)").run(repo);
}

export function worktreeRepos(): string[] {
  return (db.prepare("SELECT repo FROM worktree_repos").all() as { repo: string }[]).map((r) => r.repo);
}

db.exec(`
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`);

/** A JSON value stored under a key, or the fallback when there is none. */
export function readSetting<T>(key: string, fallback: T): T {
  const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as
    | { value: string }
    | undefined;
  return row ? { ...fallback, ...JSON.parse(row.value) } : fallback;
}

export function writeSetting(key: string, value: unknown): void {
  db.prepare(
    "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(key, JSON.stringify(value));
}

type ThreadRow = {
  id: string;
  title: string;
  provider: string;
  model: string;
  effort: string;
  cwd: string;
  permission_mode: string;
  provider_session_id: string | null;
  flow: string | null;
  imported_from: string | null;
  archived_at: string | null;
  worktree: string | null;
  created_at: string;
  updated_at: string;
};

export type ThreadRecord = Omit<Thread, "running" | "waiting">;

const toThread = (r: ThreadRow): ThreadRecord => ({
  id: r.id,
  title: r.title,
  provider: r.provider as ProviderId,
  model: r.model,
  effort: r.effort as Effort,
  cwd: r.cwd,
  permissionMode: r.permission_mode as PermissionMode,
  providerSessionId: r.provider_session_id,
  flow: r.flow ? (JSON.parse(r.flow) as Flow) : null,
  importedFrom: r.imported_from,
  archivedAt: r.archived_at,
  worktree: r.worktree ? (JSON.parse(r.worktree) as ThreadWorktree) : null,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export function listThreads(): ThreadRecord[] {
  const rows = db
    .prepare("SELECT * FROM threads ORDER BY updated_at DESC")
    .all() as ThreadRow[];
  return rows.map(toThread);
}

export function getThread(id: string): ThreadRecord | undefined {
  const row = db.prepare("SELECT * FROM threads WHERE id = ?").get(id) as
    | ThreadRow
    | undefined;
  return row ? toThread(row) : undefined;
}

export function insertThread(t: ThreadRecord): void {
  db.prepare(
    `INSERT INTO threads (id, title, provider, model, effort, cwd, permission_mode,
       provider_session_id, flow, imported_from, worktree, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    t.id,
    t.title,
    t.provider,
    t.model,
    t.effort,
    t.cwd,
    t.permissionMode,
    t.providerSessionId,
    t.flow ? JSON.stringify(t.flow) : null,
    t.importedFrom,
    t.worktree ? JSON.stringify(t.worktree) : null,
    t.createdAt,
    t.updatedAt,
  );
  rememberSession(t.id, t.providerSessionId);
  rememberSession(t.id, t.importedFrom);
}

const COLUMNS = {
  title: "title",
  provider: "provider",
  flow: "flow",
  model: "model",
  effort: "effort",
  permissionMode: "permission_mode",
  providerSessionId: "provider_session_id",
} as const;

/** Archives or restores a thread without moving it in the recent list. */
export function setArchived(id: string, archivedAt: string | null): void {
  db.prepare("UPDATE threads SET archived_at = ? WHERE id = ?").run(archivedAt, id);
}

export function updateThread(
  id: string,
  patch: Partial<Pick<ThreadRecord, keyof typeof COLUMNS>>,
): void {
  // Only known columns: the patch may come from a wider object.
  const entries = Object.entries(patch).filter(([k, v]) => k in COLUMNS && v !== undefined);
  const sets = entries.map(([k]) => `${COLUMNS[k as keyof typeof COLUMNS]} = ?`);
  sets.push("updated_at = ?");
  db.prepare(`UPDATE threads SET ${sets.join(", ")} WHERE id = ?`).run(
    ...entries.map(([, v]) => (v !== null && typeof v === "object" ? JSON.stringify(v) : v) as string | null),
    new Date().toISOString(),
    id,
  );
  if (patch.providerSessionId) rememberSession(id, patch.providerSessionId);
}

export function deleteThread(id: string): void {
  db.prepare("DELETE FROM thread_sessions WHERE thread_id = ?").run(id);
  db.prepare("DELETE FROM events WHERE thread_id = ?").run(id);
  db.prepare("DELETE FROM threads WHERE id = ?").run(id);
}

export function appendEvent(threadId: string, event: ThreadEvent): StoredEvent {
  const { next } = db
    .prepare("SELECT COALESCE(MAX(seq), 0) + 1 AS next FROM events WHERE thread_id = ?")
    .get(threadId) as { next: number };
  const at = new Date().toISOString();
  db.prepare("INSERT INTO events (thread_id, seq, at, payload) VALUES (?, ?, ?, ?)").run(
    threadId,
    next,
    at,
    JSON.stringify(event),
  );
  return { seq: next, at, event };
}

export function listEvents(threadId: string): StoredEvent[] {
  const rows = db
    .prepare("SELECT seq, at, payload FROM events WHERE thread_id = ? ORDER BY seq")
    .all(threadId) as { seq: number; at: string; payload: string }[];
  return rows.map((r) => ({ seq: r.seq, at: r.at, event: JSON.parse(r.payload) }));
}

/** Adds many events at once, keeping their original times. */
export function insertEvents(threadId: string, events: { at: string; event: ThreadEvent }[]): void {
  const insert = db.prepare("INSERT INTO events (thread_id, seq, at, payload) VALUES (?, ?, ?, ?)");
  db.exec("BEGIN");
  try {
    events.forEach((e, i) => insert.run(threadId, i + 1, e.at, JSON.stringify(e.event)));
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

/** Threads by the provider session they hold, for spotting what is already imported. */
export function threadsBySession(): Map<string, string> {
  const rows = db.prepare("SELECT session_id, thread_id FROM thread_sessions").all() as {
    session_id: string;
    thread_id: string;
  }[];
  return new Map(rows.map((r) => [r.session_id, r.thread_id]));
}
