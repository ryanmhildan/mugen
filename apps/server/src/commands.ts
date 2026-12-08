import { readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { AgentCommand } from "@mugen/contracts";

// Claude Code's own slash commands for the / menu in the composer: custom
// commands (`.claude/commands/**/*.md`, a subfolder adds a `folder:` prefix)
// and skills (`.claude/skills/<name>/SKILL.md`), from the thread's folder and
// from the user's Claude config. Mugen only reads them; picking one writes
// `/name` into the message and Claude Code expands it when the turn runs.

const MAX_PER_SOURCE = 200;

/** Claude Code's config folder, read when asked so tests can point it elsewhere. */
const configDir = () => process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude");

/** The `key: value` lines of a Markdown file's front matter. */
export function frontMatter(text: string): { fields: Record<string, string>; body: string } {
  const fields: Record<string, string> = {};
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (!match) return { fields, body: text };
  for (const line of match[1]!.split(/\r?\n/)) {
    const kv = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line);
    if (kv) fields[kv[1]!.toLowerCase()] = kv[2]!.trim().replace(/^(["'])(.*)\1$/, "$2");
  }
  return { fields, body: text.slice(match[0].length) };
}

/** What a command says about itself: its description, else its first line of text. */
function describe(text: string): { description: string; argumentHint?: string } {
  const { fields, body } = frontMatter(text);
  const first = body
    .split(/\r?\n/)
    .map((l) => l.replace(/^#+\s*/, "").trim())
    .find((l) => l.length > 0);
  const description = (fields.description || first || "").slice(0, 160);
  const hint = fields["argument-hint"];
  return hint ? { description, argumentHint: hint } : { description };
}

function read(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

function entries(dir: string) {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

function customCommands(dir: string, scope: AgentCommand["scope"]): AgentCommand[] {
  const found: AgentCommand[] = [];
  const visit = (sub: string[], depth: number) => {
    if (depth > 3) return;
    for (const entry of entries(join(dir, ...sub))) {
      if (found.length >= MAX_PER_SOURCE) return;
      if (entry.isDirectory()) {
        visit([...sub, entry.name], depth + 1);
      } else if (entry.isFile() && entry.name.endsWith(".md")) {
        const text = read(join(dir, ...sub, entry.name));
        if (text === null) continue;
        const name = [...sub, entry.name.slice(0, -3)].join(":");
        found.push({ name, scope, kind: "command", ...describe(text) });
      }
    }
  };
  visit([], 0);
  return found;
}

function skills(dir: string, scope: AgentCommand["scope"]): AgentCommand[] {
  const found: AgentCommand[] = [];
  for (const entry of entries(dir)) {
    if (found.length >= MAX_PER_SOURCE) break;
    if (!entry.isDirectory()) continue;
    const text = read(join(dir, entry.name, "SKILL.md"));
    if (text === null) continue;
    const { fields } = frontMatter(text);
    // A skill can hide itself from the / menu.
    if (fields["user-invocable"] === "false") continue;
    found.push({ name: fields.name || entry.name, scope, kind: "skill", ...describe(text) });
  }
  return found;
}

/** Claude Code commands available in `cwd`: the project's first, then the user's. */
export function agentCommands(cwd: string): AgentCommand[] {
  const project = join(cwd, ".claude");
  const user = configDir();
  const all = [
    ...customCommands(join(project, "commands"), "project"),
    ...skills(join(project, "skills"), "project"),
    ...customCommands(join(user, "commands"), "user"),
    ...skills(join(user, "skills"), "user"),
  ];
  // A project command wins over a user command of the same name.
  const seen = new Set<string>();
  return all
    .filter((c) => !seen.has(c.name) && seen.add(c.name))
    .sort((a, b) => (a.scope === b.scope ? a.name.localeCompare(b.name) : a.scope === "project" ? -1 : 1));
}
