import type { FileDiff, ToolKind } from "@mugen/contracts";

/** The shared fields of a tool call, read from Claude Code's tool inputs. */
export interface ToolShape {
  tool: ToolKind;
  title: string;
  paths?: string[];
  command?: string;
  diffs?: FileDiff[];
}

const str = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);

export function describeClaudeTool(name: string, raw: unknown): ToolShape {
  const input = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const path = str(input.file_path) ?? str(input.notebook_path);
  const paths = path ? [path] : undefined;

  switch (name) {
    case "Read":
      return { tool: "read", title: `Read ${path ?? "file"}`, paths };
    case "Write":
      return {
        tool: "edit",
        title: `Write ${path ?? "file"}`,
        paths,
        diffs: path ? [{ path, oldText: null, newText: str(input.content) ?? "" }] : undefined,
      };
    case "Edit":
      return {
        tool: "edit",
        title: `Edit ${path ?? "file"}`,
        paths,
        diffs: path
          ? [{ path, oldText: String(input.old_string ?? ""), newText: String(input.new_string ?? "") }]
          : undefined,
      };
    case "MultiEdit": {
      const edits = Array.isArray(input.edits) ? (input.edits as Record<string, unknown>[]) : [];
      return {
        tool: "edit",
        title: `Edit ${path ?? "file"}`,
        paths,
        diffs: path
          ? edits.map((e) => ({ path, oldText: String(e.old_string ?? ""), newText: String(e.new_string ?? "") }))
          : undefined,
      };
    }
    case "NotebookEdit":
      return { tool: "edit", title: `Edit ${path ?? "notebook"}`, paths };
    case "Bash": {
      const command = str(input.command);
      return { tool: "execute", title: str(input.description) ?? command ?? "Run command", command };
    }
    case "BashOutput":
    case "KillShell":
    case "KillBash":
      return { tool: "execute", title: name === "BashOutput" ? "Read command output" : "Stop command" };
    case "Glob":
    case "Grep": {
      const where = str(input.path);
      return {
        tool: "search",
        title: `${name === "Grep" ? "Search" : "Find files"} ${str(input.pattern) ?? ""}`.trim(),
        paths: where ? [where] : undefined,
      };
    }
    case "WebFetch":
      return { tool: "fetch", title: `Fetch ${str(input.url) ?? ""}`.trim() };
    case "WebSearch":
      return { tool: "fetch", title: `Search the web: ${str(input.query) ?? ""}`.trim() };
    case "Task":
    case "Agent":
      return { tool: "agent", title: str(input.description) ?? "Run subagent" };
    case "TodoWrite":
      return { tool: "think", title: "Update plan" };
    case "ExitPlanMode":
      return { tool: "think", title: "Present plan" };
    default:
      return { tool: "other", title: name.startsWith("mcp__") ? name.split("__").slice(1).join(" · ") : name, paths };
  }
}
