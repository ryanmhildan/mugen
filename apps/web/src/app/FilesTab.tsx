import { Suspense, lazy, useEffect, useMemo, useState } from "react";
import { ArrowLeft, ChevronRight, FileText, Folder, RefreshCw, WrapText } from "lucide-react";
import type { ClientMessage } from "@mugen/contracts";
import { IconButton, Input, Spinner } from "../design/components.tsx";
import type { Listen } from "../useMugen.ts";
import { buildTree, filterFiles, type TreeDir } from "./fileTree.ts";

const CodeView = lazy(() => import("../design/CodeView.tsx").then((m) => ({ default: m.CodeView })));

// The thread's folder: its files as a tree (git's list in a repository, so
// ignored files stay out), and one file at a time, read-only.

export default function FilesTab(props: {
  cwd: string;
  send: (msg: ClientMessage) => void;
  listen: Listen;
  /** The file shown (kept on the tab, so a reload or a transcript link can set it); none shows the tree. */
  path?: string;
  /** A line to bring into view in it. */
  line?: number;
  /** Changes on every request to show a file, so it is read again and the line shown again. */
  reveal?: number;
  onPath: (path: string | null) => void;
}) {
  const { cwd, send, listen } = props;
  const path = props.path ?? null;
  const setPath = props.onPath;
  const [files, setFiles] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [file, setFile] = useState<{ path: string; text: string | null; note?: string } | null>(null);
  const [wrap, setWrap] = useState(false);

  useEffect(
    () =>
      listen((msg) => {
        if (msg.t === "files.list" && msg.cwd === cwd) {
          setFiles(msg.files);
          setError(msg.error ?? null);
        }
        if (msg.t === "file.content" && msg.cwd === cwd) setFile({ path: msg.path, text: msg.text, ...(msg.note ? { note: msg.note } : {}) });
      }),
    [cwd, listen],
  );

  const refresh = () => {
    setFiles(null);
    send({ t: "files.list", cwd });
  };
  useEffect(refresh, [cwd]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!path) return;
    setFile(null);
    send({ t: "file.read", cwd, path });
  }, [path, cwd, send, props.reveal]);

  const tree = useMemo(() => (files ? buildTree(files) : null), [files]);
  const matches = useMemo(() => (files && query.trim() ? filterFiles(files, query) : null), [files, query]);

  if (path) {
    return (
      <div className="files">
        <div className="files__bar">
          <IconButton label="Back to the files" size="sm" onClick={() => setPath(null)}>
            <ArrowLeft size={14} />
          </IconButton>
          <span className="files__path" title={path}>
            {path}
          </span>
          <span className="spacer" />
          <IconButton label={wrap ? "Don't wrap lines" : "Wrap lines"} size="sm" aria-pressed={wrap} onClick={() => setWrap(!wrap)}>
            <WrapText size={14} />
          </IconButton>
          <IconButton label="Read the file again" size="sm" onClick={() => send({ t: "file.read", cwd, path })}>
            <RefreshCw size={14} />
          </IconButton>
        </div>
        <div className="files__code">
          {!file || file.path !== path ? (
            <p className="files__note">
              <Spinner /> Reading…
            </p>
          ) : file.text === null ? (
            <p className="files__note">{file.note ?? "This file can't be shown."}</p>
          ) : (
            <Suspense
              fallback={
                <p className="files__note">
                  <Spinner />
                </p>
              }
            >
              <CodeView path={path} text={file.text} wrap={wrap} line={props.line} reveal={props.reveal} />
            </Suspense>
          )}
        </div>
      </div>
    );
  }

  const toggle = (dir: string) => {
    const next = new Set(open);
    if (next.has(dir)) next.delete(dir);
    else next.add(dir);
    setOpen(next);
  };

  return (
    <div className="files">
      <div className="files__bar">
        <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a file" aria-label="Find a file" />
        <IconButton label="List the files again" size="sm" onClick={refresh}>
          <RefreshCw size={14} />
        </IconButton>
      </div>
      <div className="files__list" role="tree" aria-label="Files">
        {error && <p className="files__note">{error}</p>}
        {!files && !error && (
          <p className="files__note">
            <Spinner /> Listing files…
          </p>
        )}
        {files?.length === 0 && !error && <p className="files__note">No files here.</p>}
        {matches
          ? matches.map((f) => (
              <button key={f} type="button" className="files__item" onClick={() => setPath(f)} title={f}>
                <FileText size={14} />
                <span className="files__name">{f.slice(f.lastIndexOf("/") + 1)}</span>
                <span className="files__dir">{f.includes("/") ? f.slice(0, f.lastIndexOf("/")) : ""}</span>
              </button>
            ))
          : tree && <Dir dir={tree} depth={0} open={open} onToggle={toggle} onFile={setPath} />}
        {matches?.length === 0 && <p className="files__note">No file matches.</p>}
      </div>
    </div>
  );
}

function Dir(props: { dir: TreeDir; depth: number; open: Set<string>; onToggle: (path: string) => void; onFile: (path: string) => void }) {
  const { dir, depth } = props;
  const indent = { paddingInlineStart: `calc(var(--space-2) + ${depth} * var(--space-4))` };
  return (
    <>
      {dir.dirs.map((d) => {
        const expanded = props.open.has(d.path);
        return (
          <div key={d.path} role="treeitem" aria-expanded={expanded}>
            <button type="button" className="files__item" style={indent} onClick={() => props.onToggle(d.path)}>
              <ChevronRight size={13} className="files__chevron" />
              <Folder size={14} />
              <span className="files__name">{d.name}</span>
            </button>
            {expanded && <Dir {...props} dir={d} depth={depth + 1} />}
          </div>
        );
      })}
      {dir.files.map((f) => (
        <button key={f.path} type="button" role="treeitem" className="files__item files__item--file" style={indent} onClick={() => props.onFile(f.path)}>
          <FileText size={14} />
          <span className="files__name">{f.name}</span>
        </button>
      ))}
    </>
  );
}
