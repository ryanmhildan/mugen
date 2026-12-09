import { useEffect, useMemo, useRef } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  Bot,
  Brain,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  FilePen,
  FileText,
  FoldVertical,
  Globe,
  Search,
  ShieldX,
  SquareTerminal,
  Wrench,
} from "lucide-react";
import { findModel, type FileDiff, type StoredEvent, type ThreadEvent, type ToolKind } from "@mugen/contracts";
import { Badge, DiffView, ProviderMark, Spinner } from "../design/components.tsx";
import { formatTokens, relativePaths as relative, toolSummary, truncate } from "./format.ts";
import { attachmentUrl } from "./images.ts";

type ToolCall = Extract<ThreadEvent, { kind: "tool_call" }>;
type ToolResult = Extract<ThreadEvent, { kind: "tool_result" }>;
type Permission = Extract<ThreadEvent, { kind: "permission" }>;

const ICONS: Record<ToolKind, typeof Wrench> = {
  read: FileText,
  edit: FilePen,
  execute: SquareTerminal,
  search: Search,
  fetch: Globe,
  think: Brain,
  agent: Bot,
  other: Wrench,
};

export function Transcript(props: {
  threadId: string;
  events: StoredEvent[] | undefined;
  live: string;
  running: boolean;
  cwd: string;
}) {
  const { events, live, running, cwd } = props;
  const scroller = useRef<HTMLDivElement>(null);

  const { results, permissions, toolIds } = useMemo(() => {
    const results = new Map<string, ToolResult>();
    const permissions = new Map<string, Permission>();
    const toolIds = new Set<string>();
    for (const e of events ?? []) {
      const ev = e.event;
      if (ev.kind === "tool_result") results.set(ev.toolId, ev);
      if (ev.kind === "tool_call") toolIds.add(ev.toolId);
      if (ev.kind === "permission" && ev.toolId) permissions.set(ev.toolId, ev);
    }
    return { results, permissions, toolIds };
  }, [events]);

  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [events?.length, live, running]);

  return (
    <div className="transcript" ref={scroller}>
      <div className="transcript-inner">
        {!events && <p className="transcript-note">Loading…</p>}
        {events?.length === 0 && !running && <p className="transcript-note">Send a message to start.</p>}
        {events?.map((e) => {
          const ev = e.event;
          switch (ev.kind) {
            case "user":
              return (
                <div key={e.seq} className="msg-user">
                  {ev.images && ev.images.length > 0 && (
                    <div className="msg-user__images">
                      {ev.images.map((img) => (
                        <img key={img.id} src={attachmentUrl(props.threadId, img.id)} alt={img.name} title={img.name} loading="lazy" />
                      ))}
                    </div>
                  )}
                  {ev.text}
                </div>
              );
            case "assistant":
              return (
                <div key={e.seq} className="msg-assistant prose">
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>{ev.text}</ReactMarkdown>
                </div>
              );
            case "tool_call":
              return (
                <ToolRow
                  key={e.seq}
                  call={ev}
                  result={results.get(ev.toolId)}
                  permission={permissions.get(ev.toolId)}
                  running={running}
                  cwd={cwd}
                />
              );
            case "permission":
              // Shown on its tool row when there is one.
              if (ev.toolId && toolIds.has(ev.toolId)) return null;
              return (
                <div key={e.seq} className={`permission permission--${ev.outcome}`}>
                  <ShieldX size={13} />
                  {ev.outcome === "denied" ? "Blocked" : "Allowed"}: {relative(ev.title, cwd)}
                  {ev.reason && <span className="permission__reason">· {ev.reason}</span>}
                </div>
              );
            case "handoff": {
              const to = findModel(ev.toModel);
              return (
                <div key={e.seq} className="handoff" role="separator">
                  <span className="handoff__label">
                    {to && <ProviderMark provider={to.provider} size={12} />}
                    {ev.reason === "execute" ? "Plan approved · building with" : "Handed over to"}{" "}
                    {to?.label ?? ev.toModel}
                    <span className="permission__reason">from {findModel(ev.fromModel)?.label ?? ev.fromModel}</span>
                  </span>
                </div>
              );
            }
            case "compacted":
              return (
                <div key={e.seq} className="handoff" role="separator">
                  <span className="handoff__label">
                    <FoldVertical size={12} />
                    {ev.trigger === "auto" ? "Context was full · conversation compacted" : "Conversation compacted"}
                    {ev.tokensBefore != null && (
                      <span className="permission__reason">from {formatTokens(ev.tokensBefore)} tokens</span>
                    )}
                  </span>
                </div>
              );
            case "tool_result":
              return null;
            case "turn_end":
              return (
                <div key={e.seq} className={`turn-end ${ev.ok ? "" : "turn-end--failed"}`}>
                  {ev.ok ? <CircleCheck size={12} /> : <CircleAlert size={12} />}
                  {ev.ok ? "Done" : ev.error ?? "Failed"}
                  {ev.durationMs != null && <span>· {(ev.durationMs / 1000).toFixed(1)}s</span>}
                </div>
              );
          }
        })}
        {live && (
          <div className="msg-assistant prose">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{live}</ReactMarkdown>
          </div>
        )}
        {running && !live && (
          <div className="working">
            <Spinner size={11} /> Working…
          </div>
        )}
      </div>
    </div>
  );
}

function ToolRow(props: {
  call: ToolCall;
  result: ToolResult | undefined;
  permission: Permission | undefined;
  running: boolean;
  cwd: string;
}) {
  const { call, result, permission, cwd } = props;
  const tool = call.tool ?? "other";
  const Icon = ICONS[tool];
  const title = relative(call.title ?? (toolSummary(call.input) || call.name), cwd);
  const denied = permission?.outcome === "denied";
  const failed = result?.isError && !denied;
  // Reported changes are the truth; planned ones show until the result arrives.
  const diffs: FileDiff[] = result?.diffs ?? call.diffs ?? [];
  const output = result?.output ?? "";

  return (
    <details className={`tool ${failed ? "tool--error" : ""} ${denied ? "tool--denied" : ""}`}>
      <summary>
        <ChevronRight size={13} className="tool__chevron" />
        <Icon size={14} className="tool__icon" />
        <span className="tool__title">{title}</span>
        {diffs.length > 0 && <DiffStat diffs={diffs} />}
        <span className="spacer" />
        {!result && !denied && props.running && <Spinner size={10} />}
        {denied && <Badge tone="danger">Blocked</Badge>}
        {failed && <CircleAlert size={13} className="tool__status" />}
      </summary>
      <div className="tool__detail">
        {denied && permission?.reason && <p className="tool__note">{permission.reason}</p>}
        {tool === "execute" && call.command && (
          <pre className="tool__body tool__cmd">
            <span className="tool__prompt">$ </span>
            {call.command}
            {output && `\n\n${truncate(output, 4000)}`}
          </pre>
        )}
        {diffs.map((d, i) => (
          <DiffView key={i} path={relative(d.path, cwd)} oldText={d.oldText} newText={d.newText} />
        ))}
        {tool !== "execute" && diffs.length === 0 && (
          <>
            <pre className="tool__body">{JSON.stringify(call.input, null, 2)}</pre>
            {result && <pre className="tool__body tool__out">{truncate(output, 4000) || "(no output)"}</pre>}
          </>
        )}
        {tool !== "execute" && diffs.length > 0 && result?.isError && (
          <pre className="tool__body tool__out">{truncate(output, 4000)}</pre>
        )}
      </div>
    </details>
  );
}

function DiffStat({ diffs }: { diffs: FileDiff[] }) {
  let add = 0;
  let del = 0;
  for (const d of diffs) {
    const before = d.oldText ? d.oldText.split("\n") : [];
    const after = d.newText.split("\n");
    // Cheap count for the summary; the full diff is computed when opened.
    const common = new Set(before);
    add += after.filter((l) => !common.has(l)).length;
    const next = new Set(after);
    del += before.filter((l) => !next.has(l)).length;
  }
  return (
    <span className="tool__stat">
      <span className="ui-diff__stat--add">+{add}</span> <span className="ui-diff__stat--del">−{del}</span>
    </span>
  );
}
