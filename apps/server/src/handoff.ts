import { findModel, type StoredEvent, type ThreadEvent } from "@mugen/contracts";

// A provider's native session can't move to another provider. When a thread
// starts a new session after it already has history (a model switch, or the
// execute step of a flow), the new agent gets the transcript as context.

const MAX_CHARS = 60_000;

const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max)}\n[… ${text.length - max} more characters]` : text;

const modelName = (id?: string) => (id ? (findModel(id)?.label ?? id) : "agent");

function render(ev: ThreadEvent, model: string | undefined, results: Map<string, Extract<ThreadEvent, { kind: "tool_result" }>>): string | null {
  switch (ev.kind) {
    case "user":
      return `## User\n${[ev.text, ...(ev.images ?? []).map((i) => `[image: ${i.name}]`)].filter(Boolean).join("\n")}`;
    case "assistant":
      return `## Assistant (${modelName(ev.model ?? model)})\n${ev.text}`;
    case "tool_call": {
      const result = results.get(ev.toolId);
      const lines = [`### Tool: ${ev.title ?? ev.name}`];
      if (ev.command) lines.push(`$ ${ev.command}`);
      const diffs = result?.diffs ?? ev.diffs ?? [];
      for (const d of diffs) {
        lines.push(
          d.oldText === null
            ? `New content of ${d.path}:\n${clip(d.newText, 3000)}`
            : `Change in ${d.path}:\n--- before\n${clip(d.oldText, 1500)}\n+++ after\n${clip(d.newText, 1500)}`,
        );
      }
      if (result && diffs.length === 0 && ev.tool !== "read") {
        lines.push(`${result.isError ? "Failed" : "Output"}:\n${clip(result.output, 1500)}`);
      } else if (result?.isError) {
        lines.push(`Failed: ${clip(result.output, 500)}`);
      }
      return lines.join("\n");
    }
    case "permission":
      return `### Permission ${ev.outcome}: ${ev.title}`;
    case "handoff":
      return `## Handed over from ${modelName(ev.fromModel)} to ${modelName(ev.toModel)}`;
    case "turn_end":
      return ev.ok ? null : `(turn ended: ${ev.error ?? "failed"})`;
    case "tool_result":
    case "compacted":
      return null;
  }
}

/** The history before the current message, as text for another agent. Null when there is none. */
export function transcriptContext(history: StoredEvent[]): string | null {
  const results = new Map<string, Extract<ThreadEvent, { kind: "tool_result" }>>();
  for (const e of history) if (e.event.kind === "tool_result") results.set(e.event.toolId, e.event);

  let model: string | undefined;
  const parts: string[] = [];
  for (const e of history) {
    if (e.event.kind === "handoff") model = e.event.toModel;
    const text = render(e.event, model, results);
    if (text) parts.push(text);
  }
  if (parts.length === 0) return null;

  // Keep the start (the task) and as much of the recent end as fits.
  let total = parts.reduce((n, p) => n + p.length + 2, 0);
  let dropped = 0;
  while (total > MAX_CHARS && parts.length > 2) {
    total -= parts[1].length + 2;
    parts.splice(1, 1);
    dropped++;
  }
  if (dropped) parts.splice(1, 0, `[… ${dropped} earlier entries left out]`);
  return parts.join("\n\n");
}

export function withContext(context: string, prompt: string): string {
  const block = [
    "<previous_conversation>",
    "This thread started with another coding agent. Below is what happened so far, oldest first.",
    "Files may have changed since; read them again before you edit them.",
    "",
    context,
    "</previous_conversation>",
  ];
  // A slash command only runs when the message starts with it (Claude Code
  // expands `/name args`), so the transcript goes after the message and
  // becomes part of the arguments, which still reach the agent.
  if (/^\/[\w:.-]+(\s|$)/.test(prompt)) return [prompt, "", ...block].join("\n");
  return [...block, "", prompt].join("\n");
}

export function researchPrompt(task: string): string {
  return [
    task,
    "",
    "<research_mode>",
    "This is the research step. Investigate the task and the code; do not change project files.",
    "End your reply with a complete, step-by-step implementation plan written in the reply itself",
    "(not only in a separate file): the files to change, what to change in each, and how to verify it.",
    "Another agent will carry out the plan after the user reviews it.",
    "</research_mode>",
  ].join("\n");
}

export function executePrompt(note?: string): string {
  return [
    "The user reviewed the research above and approved the plan. Carry it out now: make the changes and verify them.",
    note?.trim() ? `\nNotes from the user's review:\n${note.trim()}` : "",
  ].join("\n");
}
