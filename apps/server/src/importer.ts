import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DEFAULT_MODEL, findModel, type ClaudeSessionInfo, type ThreadEvent } from "@mugen/contracts";
import { describeClaudeTool } from "./providers/claude-tools.ts";
import { toolResultText } from "./providers/claude.ts";

// Reads Claude Code's own session files (~/.claude/projects/<folder>/<id>.jsonl).
// Only the conversation is taken: user and assistant text and tool calls.
// The files hold no credentials, and Mugen never writes to them.

const PROJECTS = join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"), "projects");
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PEEK = 256 * 1024;

type Line = Record<string, any>;

function parseLines(text: string): Line[] {
  const out: Line[] = [];
  for (const raw of text.split("\n")) {
    if (!raw.trim()) continue;
    try {
      out.push(JSON.parse(raw));
    } catch {
      // A line cut off at the edge of a peek, or a partial write.
    }
  }
  return out;
}

function readSlice(path: string, from: number, length: number): string {
  const fd = openSync(path, "r");
  try {
    const buf = Buffer.alloc(length);
    const n = readSync(fd, buf, 0, length, from);
    return buf.subarray(0, n).toString("utf8");
  } finally {
    closeSync(fd);
  }
}

const AUTOMATED = /^\s*<(task-notification|scheduled-task|local-command-stdout|local-command-stderr|local-command-caveat)\b/;

/** The text a person typed, or null for meta, automated and tool-result lines. */
export function userText(o: Line): string | null {
  if (o.type !== "user" || o.isMeta || o.isSidechain || o.isCompactSummary) return null;
  if (o.origin && typeof o.origin === "object" && o.origin.kind !== "human") return null;
  const content = o.message?.content;
  const parts: string[] = [];
  if (typeof content === "string") parts.push(content);
  else if (Array.isArray(content)) {
    for (const block of content) {
      if (block?.type === "text") parts.push(String(block.text));
      else if (block?.type === "image") parts.push("[image]");
    }
  }
  let text = parts.join("\n").replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "");
  if (AUTOMATED.test(text)) return null;
  const command = text.match(/<command-name>([\s\S]*?)<\/command-name>/);
  if (command) {
    const args = text.match(/<command-args>([\s\S]*?)<\/command-args>/)?.[1] ?? "";
    text = `${command[1].trim()} ${args.trim()}`;
  }
  text = text.replace(/<\/?pasted_content[^>]*>/g, "").trim();
  return text || null;
}

function titleFrom(lines: Line[]): string | null {
  let ai: string | null = null;
  let custom: string | null = null;
  for (const o of lines) {
    if (o.type === "custom-title" && o.customTitle) custom = String(o.customTitle);
    if (o.type === "ai-title" && o.aiTitle) ai = String(o.aiTitle);
  }
  return custom ?? ai;
}

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim().slice(0, 80);

export function listClaudeSessions(imported: Map<string, string>): ClaudeSessionInfo[] {
  if (!existsSync(PROJECTS)) return [];
  const sessions: ClaudeSessionInfo[] = [];
  for (const folder of readdirSync(PROJECTS, { withFileTypes: true })) {
    if (!folder.isDirectory()) continue;
    const dir = join(PROJECTS, folder.name);
    for (const file of readdirSync(dir)) {
      const id = file.replace(/\.jsonl$/, "");
      if (!file.endsWith(".jsonl") || !SESSION_ID.test(id)) continue;
      const path = join(dir, file);
      const stat = statSync(path);
      const head = parseLines(readSlice(path, 0, PEEK));
      const tail = stat.size > PEEK ? parseLines(readSlice(path, stat.size - PEEK, PEEK)) : head;
      // The latest folder: a session can move, and resuming needs where it is now.
      const cwd = ([...tail].reverse().find((o) => typeof o.cwd === "string")?.cwd ??
        head.find((o) => typeof o.cwd === "string")?.cwd) as string | undefined;
      const first = head.map(userText).find((t): t is string => t !== null);
      if (!cwd || !first) continue; // nothing anyone said
      sessions.push({
        id,
        cwd,
        title: oneLine(titleFrom(tail) ?? first),
        updatedAt: stat.mtime.toISOString(),
        sizeBytes: stat.size,
        threadId: imported.get(id) ?? null,
      });
    }
  }
  return sessions.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

function findSessionFile(id: string): string {
  if (!SESSION_ID.test(id)) throw new Error("Not a Claude Code session id.");
  if (existsSync(PROJECTS)) {
    for (const folder of readdirSync(PROJECTS, { withFileTypes: true })) {
      const path = join(PROJECTS, folder.name, `${id}.jsonl`);
      if (folder.isDirectory() && existsSync(path)) return path;
    }
  }
  throw new Error("That Claude Code session was not found.");
}

/** Claude Code writes model ids with date or context suffixes; Mugen lists the plain ones. */
function knownModel(id: string | undefined): string {
  if (!id) return DEFAULT_MODEL;
  const plain = id.replace(/\[.*\]$/, "").replace(/-\d{8}$/, "");
  return findModel(plain)?.id ?? DEFAULT_MODEL;
}

export interface ImportedSession {
  cwd: string;
  title: string;
  model: string;
  createdAt: string;
  updatedAt: string;
  events: { at: string; event: ThreadEvent }[];
}

export function readClaudeSession(id: string): ImportedSession {
  const lines = parseLines(readFileSync(findSessionFile(id), "utf8"));
  const events: ImportedSession["events"] = [];
  let cwd: string | undefined;
  let model: string | undefined;
  let lastAt = new Date().toISOString();
  let turnOpen = false;
  const endTurn = (at: string) => {
    if (turnOpen) events.push({ at, event: { kind: "turn_end", ok: true } });
    turnOpen = false;
  };

  for (const o of lines) {
    if (o.isSidechain) continue;
    const at = typeof o.timestamp === "string" ? o.timestamp : lastAt;
    if (typeof o.cwd === "string") cwd = o.cwd;

    if (o.type === "user") {
      const content = o.message?.content;
      if (Array.isArray(content)) {
        for (const block of content) {
          if (block?.type !== "tool_result") continue;
          events.push({
            at,
            event: {
              kind: "tool_result",
              toolId: String(block.tool_use_id),
              output: toolResultText(block.content),
              isError: block.is_error === true,
            },
          });
        }
      }
      const text = userText(o);
      if (text) {
        endTurn(lastAt);
        events.push({ at, event: { kind: "user", text } });
        turnOpen = true;
      }
    } else if (o.type === "assistant" && Array.isArray(o.message?.content)) {
      const m = o.message.model;
      if (typeof m === "string" && !m.startsWith("<")) model = m;
      for (const block of o.message.content) {
        if (block?.type === "text" && String(block.text).trim()) {
          events.push({ at, event: { kind: "assistant", text: String(block.text), model: knownModel(model) } });
        } else if (block?.type === "tool_use") {
          events.push({
            at,
            event: {
              kind: "tool_call",
              toolId: String(block.id),
              name: String(block.name),
              input: block.input,
              ...describeClaudeTool(String(block.name), block.input),
            },
          });
        }
      }
    } else {
      continue;
    }
    lastAt = at;
  }
  endTurn(lastAt);

  const firstUser = events.find((e) => e.event.kind === "user");
  if (!cwd || !firstUser) throw new Error("This session has no conversation to import.");
  const title = titleFrom(lines) ?? (firstUser.event.kind === "user" ? firstUser.event.text : "Imported session");
  return {
    cwd,
    title: oneLine(title),
    model: knownModel(model),
    createdAt: events[0].at,
    updatedAt: lastAt,
    events,
  };
}
