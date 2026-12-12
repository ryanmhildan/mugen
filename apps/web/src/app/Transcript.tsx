import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import ReactMarkdown, { defaultUrlTransform, type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  ArrowUpRight,
  Bot,
  FileDiff as FileDiffIcon,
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
import { findModel, type ClientMessage, type FileDiff, type StoredEvent, type ThreadEvent, type ToolKind } from "@mugen/contracts";
import { Badge, DiffView, ProviderMark, Spinner } from "../design/components.tsx";
import { formatTokens, relativePaths as relative, toolSummary, truncate } from "./format.ts";
import type { Listen } from "../useMugen.ts";
import { fileIndex, folderPath, linkTarget, mentionedFile, type FileIndex, type FileRef } from "./filePaths.ts";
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

/** What links in the transcript open: files in the Files tab, local pages in the Browser tab. */
interface Links {
  cwd: string;
  index: FileIndex | null;
  openFile?: (ref: FileRef) => void;
  openUrl?: (url: string) => void;
  /** Opens a file's changes in a diff tab. */
  openDiff?: (ref: FileRef) => void;
}

const LinksContext = createContext<Links>({ cwd: "", index: null });
/** Set inside a link, so inline code in it doesn't become a second link. */
const InLink = createContext(false);

export function Transcript(props: {
  threadId: string;
  events: StoredEvent[] | undefined;
  live: string;
  running: boolean;
  cwd: string;
  send?: (msg: ClientMessage) => void;
  listen?: Listen;
  onOpenFile?: (ref: FileRef) => void;
  onOpenUrl?: (url: string) => void;
  onOpenDiff?: (ref: FileRef) => void;
}) {
  const { events, live, running, cwd } = props;
  const scroller = useRef<HTMLDivElement>(null);
  // The folder's files, listed again after each turn, so inline code naming one becomes a link.
  const turns = useMemo(() => (events ?? []).filter((e) => e.event.kind === "turn_end").length, [events]);
  const index = useFileIndex(cwd, props.onOpenFile ? props.send : undefined, props.listen, turns);
  const actions = useRef({ openFile: props.onOpenFile, openUrl: props.onOpenUrl, openDiff: props.onOpenDiff });
  actions.current = { openFile: props.onOpenFile, openUrl: props.onOpenUrl, openDiff: props.onOpenDiff };
  const links = useMemo<Links>(
    () => ({
      cwd,
      index,
      openFile: props.onOpenFile && ((ref) => actions.current.openFile?.(ref)),
      openUrl: props.onOpenUrl && ((url) => actions.current.openUrl?.(url)),
      openDiff: props.onOpenDiff && ((ref) => actions.current.openDiff?.(ref)),
    }),
    [cwd, index, !props.onOpenFile, !props.onOpenUrl, !props.onOpenDiff], // eslint-disable-line react-hooks/exhaustive-deps
  );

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
    <LinksContext.Provider value={links}>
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
                    <Markdown text={ev.text} />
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
              <Markdown text={live} />
            </div>
          )}
          {running && !live && (
            <div className="working">
              <Spinner size={11} /> Working…
            </div>
          )}
        </div>
      </div>
    </LinksContext.Provider>
  );
}

function useFileIndex(cwd: string, send: ((msg: ClientMessage) => void) | undefined, listen: Listen | undefined, refresh: number) {
  const [index, setIndex] = useState<FileIndex | null>(null);
  useEffect(() => {
    if (!send || !listen) return;
    return listen((msg) => {
      if (msg.t === "files.list" && msg.cwd === cwd && !msg.error) setIndex(fileIndex(msg.files));
    });
  }, [cwd, send, listen]);
  useEffect(() => {
    if (send && listen) send({ t: "files.list", cwd });
  }, [cwd, send, listen, refresh]);
  return index;
}

// Only link addresses go through as written: the link renderer below decides
// what each one may do, and never puts a script address in the page.
const urlTransform = (url: string, key: string) => (key === "href" ? url : defaultUrlTransform(url));

const COMPONENTS: Components = { a: Link, code: InlineCode };

function Markdown({ text }: { text: string }) {
  return (
    <ReactMarkdown remarkPlugins={[remarkGfm]} urlTransform={urlTransform} components={COMPONENTS}>
      {text}
    </ReactMarkdown>
  );
}

function Link({ href, children }: { href?: string; children?: ReactNode }) {
  const links = useContext(LinksContext);
  const target = linkTarget(href, links.cwd);
  const body = <InLink.Provider value>{children}</InLink.Provider>;
  if (!target) return <span>{body}</span>;
  if (target.kind === "file") {
    if (!links.openFile) return <span>{body}</span>;
    return <FileLink fileRef={target.ref}>{body}</FileLink>;
  }
  const openUrl = target.kind === "local" ? links.openUrl : undefined;
  return (
    <a
      href={target.url}
      target="_blank"
      rel="noreferrer"
      title={openUrl ? `Open ${target.url} in the Browser tab` : target.url}
      onClick={
        openUrl &&
        ((e) => {
          e.preventDefault();
          openUrl(target.url);
        })
      }
    >
      {body}
    </a>
  );
}

function InlineCode({ className, children }: { className?: string; children?: ReactNode }) {
  const links = useContext(LinksContext);
  const inLink = useContext(InLink);
  // Fenced blocks end with a newline (or carry a language class); inline code doesn't.
  if (!className && !inLink && typeof children === "string" && !children.includes("\n") && links.index && links.openFile) {
    const ref = mentionedFile(children, links.cwd, links.index);
    if (ref)
      return (
        <FileLink fileRef={ref}>
          <code>{children}</code>
        </FileLink>
      );
  }
  return <code className={className}>{children}</code>;
}

function FileLink({ fileRef, children }: { fileRef: FileRef; children: ReactNode }) {
  const { openFile } = useContext(LinksContext);
  const where = fileRef.line ? `${fileRef.path}, line ${fileRef.line}` : fileRef.path;
  return (
    <button type="button" className="file-link" title={`Open ${where} in Files`} onClick={() => openFile?.(fileRef)}>
      {children}
    </button>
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
  const { openFile, openDiff } = useContext(LinksContext);
  const file = openFile && (tool === "read" || tool === "edit") ? toolFile(call, diffs, cwd) : null;
  const diffFile = openDiff && tool === "edit" && !denied ? toolFile(call, diffs, cwd) : null;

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
        {diffFile && (
          <button
            type="button"
            className="tool__open"
            aria-label={`Open the changes to ${diffFile.path} in a tab`}
            title={`Open the changes to ${diffFile.path} in a tab`}
            onClick={(e) => {
              e.preventDefault();
              openDiff?.({ path: diffFile.path });
            }}
          >
            <FileDiffIcon size={13} />
          </button>
        )}
        {file && (
          <button
            type="button"
            className="tool__open"
            aria-label={`Open ${file.path} in Files`}
            title={`Open ${file.path} in Files`}
            onClick={(e) => {
              // Inside <summary>: open the file without folding the row.
              e.preventDefault();
              openFile?.(file);
            }}
          >
            <ArrowUpRight size={13} />
          </button>
        )}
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
          <DiffView key={i} path={relative(d.path, cwd)} oldText={d.oldText} newText={d.newText} onOpen={diffOpener(d.path, cwd, openFile)} />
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

/** The one file a read or edit works on, inside the thread's folder; Claude's Read gives the line it starts at. */
function toolFile(call: ToolCall, diffs: FileDiff[], cwd: string): FileRef | null {
  const paths = [...new Set(call.paths?.length ? call.paths : diffs.map((d) => d.path))];
  if (paths.length !== 1) return null;
  const ref = folderPath(paths[0]!, cwd);
  if (!ref) return null;
  const offset = (call.input as { offset?: unknown } | null)?.offset;
  return call.tool === "read" && typeof offset === "number" && offset > 0 ? { ...ref, line: offset } : ref;
}

function diffOpener(path: string, cwd: string, openFile: ((ref: FileRef) => void) | undefined) {
  const ref = openFile ? folderPath(path, cwd) : null;
  return ref ? () => openFile!(ref) : undefined;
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
