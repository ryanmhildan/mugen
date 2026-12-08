import { PERMISSION_MODES, type AgentCommand, type PermissionMode } from "@mugen/contracts";

// The / menu of the composer. A message that starts with "/" lists commands:
// Mugen's own, which act at once and send nothing (switch access, open a new
// thread), and the agent's, which are written into the message as `/name `
// for the agent to expand when the turn runs (Claude Code's custom commands
// and skills).

export interface SlashCommand {
  name: string;
  description: string;
  /** What to type after the name, such as `<focus>`. */
  hint?: string;
  /** Who runs it, shown on the right: "Mugen", "Project", "User", ... */
  tag: string;
  /** Mugen's own commands act here; without `run`, the command is sent as text. */
  run?: () => void;
}

/** What is typed after the "/" when the caret is still in the first word. */
export function slashAt(text: string, caret: number): string | null {
  if (!text.startsWith("/")) return null;
  const typed = text.slice(1, caret);
  if (caret < 1 || /\s/.test(typed)) return null;
  return typed;
}

/** Whether the letters of `query` appear in `text` in order. */
function inOrder(query: string, text: string): boolean {
  let i = 0;
  for (const ch of text) if (ch === query[i] && ++i === query.length) return true;
  return query.length === 0;
}

/** Commands whose name starts with the query, then contain it, then hold its letters in order. */
export function rankCommands(commands: SlashCommand[], query: string, limit = 100): SlashCommand[] {
  const q = query.toLowerCase();
  const score = (c: SlashCommand) => {
    const name = c.name.toLowerCase();
    if (name.startsWith(q)) return 0;
    // "sync" finds "git:sync".
    if (name.split(/[:\-_]/).some((part) => part.startsWith(q))) return 1;
    if (name.includes(q)) return 2;
    if (inOrder(q, name)) return 3;
    return -1;
  };
  return commands
    .map((c, i) => ({ c, i, s: score(c) }))
    .filter((x) => x.s >= 0)
    .sort((a, b) => a.s - b.s || a.i - b.i)
    .slice(0, limit)
    .map((x) => x.c);
}

/** The message with its first word replaced by `/name `, and where the caret goes. */
export function insertCommand(text: string, name: string): { text: string; caret: number } {
  const end = text.search(/\s/);
  const rest = end < 0 ? "" : text.slice(end).replace(/^[ \t]+/, "");
  const head = `/${name} `;
  return { text: head + rest, caret: head.length };
}

/** The message without its first word, for Mugen's own commands that take none. */
export function dropCommand(text: string): string {
  const end = text.search(/\s/);
  return end < 0 ? "" : text.slice(end).trimStart();
}

/** Mugen's own: switch the access level without opening the picker. */
export function accessCommands(onMode: (mode: PermissionMode) => void): SlashCommand[] {
  const names: Record<PermissionMode, string> = { plan: "plan", default: "ask", acceptEdits: "edits", bypassPermissions: "full" };
  return PERMISSION_MODES.map((m) => ({
    name: names[m.id],
    description: `Access: ${m.label}`,
    tag: "Mugen",
    run: () => onMode(m.id),
  }));
}

/** Claude Code's commands and skills, sent as text. */
export function agentSlashCommands(list: AgentCommand[]): SlashCommand[] {
  return list.map((c) => ({
    name: c.name,
    description: c.description,
    ...(c.argumentHint ? { hint: c.argumentHint } : {}),
    tag: c.kind === "skill" ? "Skill" : c.scope === "project" ? "Project" : "User",
  }));
}
