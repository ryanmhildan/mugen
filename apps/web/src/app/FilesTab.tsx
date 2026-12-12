import { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, CaseSensitive, ChevronRight, FileText, Folder, Pencil, RefreshCw, RotateCcw, TextSearch, WrapText } from "lucide-react";
import type { ClientMessage, GrepMatch } from "@mugen/contracts";
import { Button, IconButton, Input, Spinner } from "../design/components.tsx";
import type { Listen } from "../useMugen.ts";
import { draftKept, draftPaths, eolOf, getDraft, sameText, setDraft, useDrafts, withEol } from "./drafts.ts";
import { buildTree, filterFiles, type TreeDir } from "./fileTree.ts";
import { foundSummary, groupMatches, markRanges, MIN_QUERY } from "./findInFiles.ts";

const CodeView = lazy(() => import("../design/CodeView.tsx").then((m) => ({ default: m.CodeView })));

// The thread's folder: its files as a tree (git's list in a repository, so
// ignored files stay out), and one file at a time, which Edit turns into an
// editor. Unsaved edits are kept as drafts (drafts.ts, in localStorage, so
// they outlast a restart) until saved or discarded; a save names the version it started from, so a file that changed
// on disk meanwhile (an agent's edit, say) is never overwritten unasked.
// The bar's search finds files by name, or with "Search inside files" the
// lines that contain the text (files.grep), grouped by file.

type Found = { cwd: string; matches: GrepMatch[]; truncated: boolean; error?: string };

type Shown = {
  cwd: string;
  path: string;
  /** The text the editor starts from: the file as read, or a draft. */
  text: string | null;
  note?: string;
  /** The file's text as read or last saved, and its version; edits are compared with it. */
  base?: string;
  version?: string;
  readOnly?: string;
};

let saves = 0;
let greps = 0;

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
  /** Shows a file at a line, for search results. */
  onOpen?: (path: string, line?: number) => void;
  /** After a file is saved, e.g. to read git status again. */
  onSaved?: () => void;
}) {
  const { cwd, send, listen } = props;
  const path = props.path ?? null;
  const setPath = props.onPath;
  const [files, setFiles] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [file, setFile] = useState<Shown | null>(null);
  const [wrap, setWrap] = useState(false);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<{ path: string; conflict: boolean; note: string } | null>(null);
  const pending = useRef<{ id: string; cwd: string; path: string; text: string } | null>(null);
  const [inside, setInside] = useState(false);
  const [needle, setNeedle] = useState("");
  const [matchCase, setMatchCase] = useState(false);
  const [found, setFound] = useState<Found | null>(null);
  const [searching, setSearching] = useState(false);
  const grepId = useRef<string | null>(null);
  const searchBox = useRef<HTMLInputElement>(null);
  const onSaved = useRef(props.onSaved);
  onSaved.current = props.onSaved;
  useDrafts();
  const edited = new Set(draftPaths(cwd));
  const draft = path ? getDraft(cwd, path) : undefined;

  useEffect(
    () =>
      listen((msg) => {
        if (msg.t === "files.list" && msg.cwd === cwd) {
          setFiles(msg.files);
          setError(msg.error ?? null);
        }
        if (msg.t === "files.found" && msg.requestId === grepId.current) {
          grepId.current = null;
          setSearching(false);
          setFound({ cwd: msg.cwd, matches: msg.matches, truncated: msg.truncated === true, error: msg.error });
        }
        if (msg.t === "file.content" && msg.cwd === cwd) {
          const { t: _, ...shown } = msg;
          setFile(msg.text === null ? shown : { ...shown, base: msg.text });
        }
        if (msg.t === "file.saved" && msg.requestId === pending.current?.id) {
          const done = pending.current;
          pending.current = null;
          setSaving(false);
          if (msg.error || msg.conflict || !msg.version) {
            setProblem({
              path: done.path,
              conflict: msg.conflict === true,
              note: msg.conflict ? `${done.path} changed on disk after it was read.` : (msg.error ?? "The file wasn't saved."),
            });
            return;
          }
          const version = msg.version;
          setFile((f) => (f && f.cwd === done.cwd && f.path === done.path ? { ...f, base: done.text, version } : f));
          // Typing may have gone on while it saved: what is left stays a draft.
          const d = getDraft(done.cwd, done.path);
          if (d) setDraft(done.cwd, done.path, sameText(d.doc, done.text) ? null : { ...d, base: done.text, version });
          onSaved.current?.();
        }
      }),
    [cwd, listen],
  );

  const refresh = () => {
    setFiles(null);
    send({ t: "files.list", cwd });
  };
  useEffect(refresh, [cwd]); // eslint-disable-line react-hooks/exhaustive-deps

  const grep = () => {
    if (!inside || needle.trim().length < MIN_QUERY) {
      grepId.current = null;
      setSearching(false);
      return setFound(null);
    }
    const id = `grep-${++greps}`;
    grepId.current = id;
    setSearching(true);
    send({ t: "files.grep", requestId: id, cwd, query: needle, matchCase });
  };
  // Searches a moment after typing stops.
  useEffect(() => {
    const timer = setTimeout(grep, 250);
    return () => clearTimeout(timer);
  }, [inside, needle, matchCase, cwd]); // eslint-disable-line react-hooks/exhaustive-deps

  const read = (p: string) => {
    setFile(null);
    setEditing(false);
    setProblem(null);
    send({ t: "file.read", cwd, path: p });
  };

  // A file with a draft opens from it (a link to it only moves to the line);
  // any other is read from disk, again on every request.
  useEffect(() => {
    // Back on the tree the editor is gone: a file opened again starts afresh.
    if (!path) return setFile(null);
    const d = getDraft(cwd, path);
    if (!d) return read(path);
    setFile((f) => (f && f.cwd === cwd && f.path === path ? f : { cwd, path, text: d.doc, base: d.base, version: d.version }));
    setEditing(true);
  }, [path, cwd, send, props.reveal]); // eslint-disable-line react-hooks/exhaustive-deps

  const shown = file && file.cwd === cwd && file.path === path ? file : null;

  const edit = (doc: string) => {
    if (!shown || shown.base === undefined || !shown.version) return;
    setDraft(cwd, shown.path, sameText(doc, shown.base) ? null : { doc, base: shown.base, version: shown.version });
  };

  const save = (overwrite = false) => {
    const d = shown && getDraft(cwd, shown.path);
    if (!shown || !d || pending.current) return;
    const text = withEol(d.doc, eolOf(d.base));
    const id = `save-${++saves}`;
    pending.current = { id, cwd, path: shown.path, text };
    setSaving(true);
    setProblem(null);
    send({ t: "file.write", requestId: id, cwd, path: shown.path, text, ...(overwrite ? {} : { version: d.version }) });
  };

  const discard = (ask: boolean) => {
    if (!path || (ask && !confirm(`Discard your changes to ${path}?`))) return;
    setDraft(cwd, path, null);
    read(path);
  };

  const tree = useMemo(() => (files ? buildTree(files) : null), [files]);
  const matches = useMemo(() => (files && query.trim() ? filterFiles(files, query) : null), [files, query]);

  if (path) {
    const canEdit = shown !== null && shown.text !== null && !shown.readOnly && shown.version !== undefined;
    return (
      <div className="files">
        <div className="files__bar">
          <IconButton label="Back to the files" size="sm" onClick={() => setPath(null)}>
            <ArrowLeft size={14} />
          </IconButton>
          <span className="files__path" title={path}>
            {path}
          </span>
          {draft && <span className="files__edited" role="status" aria-label="Unsaved changes" title="Unsaved changes" />}
          <span className="spacer" />
          <IconButton label={wrap ? "Don't wrap lines" : "Wrap lines"} size="sm" aria-pressed={wrap} onClick={() => setWrap(!wrap)}>
            <WrapText size={14} />
          </IconButton>
          {draft ? (
            <>
              <IconButton label="Discard your changes" size="sm" onClick={() => discard(true)} disabled={saving}>
                <RotateCcw size={14} />
              </IconButton>
              <Button size="sm" variant="primary" onClick={() => save()} disabled={saving} title="Save (Ctrl+S)" aria-keyshortcuts="Control+S">
                {saving ? <Spinner /> : null}
                Save
              </Button>
            </>
          ) : (
            <>
              {shown?.text != null && (
                <IconButton
                  label={shown.readOnly ?? (editing ? "Stop editing" : "Edit the file")}
                  size="sm"
                  aria-pressed={editing}
                  disabled={!canEdit}
                  onClick={() => setEditing(!editing)}
                >
                  <Pencil size={14} />
                </IconButton>
              )}
              <IconButton label="Read the file again" size="sm" onClick={() => read(path)}>
                <RefreshCw size={14} />
              </IconButton>
            </>
          )}
        </div>
        {draft && !draftKept(cwd, path) && (
          <div className="files__problem" role="status">
            <span>There's no room to store these changes, so they're lost when Mugen closes. Save them first.</span>
          </div>
        )}
        {problem?.path === path && (
          <div className="files__problem" role="alert">
            <span>{problem.note}</span>
            {problem.conflict && (
              <span className="files__problem-actions">
                <Button size="sm" onClick={() => save(true)}>
                  Overwrite it
                </Button>
                <Button size="sm" variant="ghost" onClick={() => discard(false)}>
                  Discard mine and read it again
                </Button>
              </span>
            )}
          </div>
        )}
        <div className="files__code">
          {!shown ? (
            <p className="files__note">
              <Spinner /> Reading…
            </p>
          ) : shown.text === null ? (
            <p className="files__note">{shown.note ?? "This file can't be shown."}</p>
          ) : (
            <Suspense
              fallback={
                <p className="files__note">
                  <Spinner />
                </p>
              }
            >
              <CodeView
                path={path}
                text={shown.text}
                wrap={wrap}
                line={props.line}
                reveal={props.reveal}
                editable={editing && canEdit}
                onEdit={edit}
                onSave={() => save()}
              />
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

  const lookInside = () => {
    setInside(!inside);
    searchBox.current?.focus();
  };
  const openAt = (p: string, line?: number) => (props.onOpen ? props.onOpen(p, line) : setPath(p));

  return (
    <div className="files">
      <div className="files__bar">
        <Input
          ref={searchBox}
          value={inside ? needle : query}
          onChange={(e) => (inside ? setNeedle : setQuery)(e.target.value)}
          placeholder={inside ? "Search inside files" : "Find a file"}
          aria-label={inside ? "Search inside files" : "Find a file"}
        />
        {inside && (
          <IconButton label="Match case" size="sm" aria-pressed={matchCase} onClick={() => setMatchCase(!matchCase)}>
            <CaseSensitive size={14} />
          </IconButton>
        )}
        <IconButton label="Search inside files" size="sm" aria-pressed={inside} onClick={lookInside}>
          <TextSearch size={14} />
        </IconButton>
        <IconButton label={inside ? "Search again" : "List the files again"} size="sm" onClick={inside ? grep : refresh}>
          <RefreshCw size={14} />
        </IconButton>
      </div>
      {inside ? (
        <SearchResults
          found={found?.cwd === cwd ? found : null}
          searching={searching}
          short={needle.trim().length < MIN_QUERY}
          edited={edited}
          onOpen={openAt}
        />
      ) : (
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
                  {edited.has(f) && <span className="files__edited" aria-label="Unsaved changes" />}
                  <span className="files__dir">{f.includes("/") ? f.slice(0, f.lastIndexOf("/")) : ""}</span>
                </button>
              ))
            : tree && <Dir dir={tree} depth={0} open={open} edited={edited} onToggle={toggle} onFile={setPath} />}
          {matches?.length === 0 && <p className="files__note">No file matches.</p>}
        </div>
      )}
    </div>
  );
}

function SearchResults(props: {
  found: Found | null;
  searching: boolean;
  /** Too little typed to search. */
  short: boolean;
  edited: Set<string>;
  onOpen: (path: string, line?: number) => void;
}) {
  const { found } = props;
  const groups = useMemo(() => groupMatches(found?.matches ?? []), [found]);
  if (props.short) return <p className="files__note">Type at least {MIN_QUERY} characters to search the files of this folder.</p>;
  return (
    <div className="files__list" aria-label="Search results" aria-busy={props.searching}>
      {props.searching && !found && (
        <p className="files__note">
          <Spinner /> Searching…
        </p>
      )}
      {found?.error && <p className="files__note">{found.error}</p>}
      {found && !found.error && found.matches.length === 0 && <p className="files__note">Nothing found.</p>}
      {found && found.matches.length > 0 && (
        <p className="grep__summary" role="status">
          {foundSummary(found.matches.length, groups.length, found.truncated)}
          {props.searching && <Spinner />}
        </p>
      )}
      {groups.map((g) => (
        <div key={g.path} className="grep__file">
          <button type="button" className="files__item" onClick={() => props.onOpen(g.path)} title={g.path}>
            <FileText size={14} />
            <span className="files__name">{g.path.slice(g.path.lastIndexOf("/") + 1)}</span>
            {props.edited.has(g.path) && <span className="files__edited" aria-label="Unsaved changes" />}
            <span className="files__dir">{g.path.includes("/") ? g.path.slice(0, g.path.lastIndexOf("/")) : ""}</span>
            <span className="grep__count">{g.matches.length}</span>
          </button>
          {g.matches.map((m) => (
            <button
              key={m.line}
              type="button"
              className="grep__line"
              onClick={() => props.onOpen(m.path, m.line)}
              aria-label={`${m.path} line ${m.line}: ${m.text}`}
            >
              <span className="grep__no">{m.line}</span>
              <span className="grep__text">
                {markRanges(m.text, m.ranges).map((piece, i) => (piece.mark ? <mark key={i}>{piece.text}</mark> : piece.text))}
              </span>
            </button>
          ))}
        </div>
      ))}
      {found?.truncated && !found.error && <p className="files__note">Only the first {found.matches.length} lines are shown. Search for something longer to narrow it down.</p>}
    </div>
  );
}

function Dir(props: {
  dir: TreeDir;
  depth: number;
  open: Set<string>;
  /** Files with unsaved edits. */
  edited: Set<string>;
  onToggle: (path: string) => void;
  onFile: (path: string) => void;
}) {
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
          {props.edited.has(f.path) && <span className="files__edited" aria-label="Unsaved changes" />}
        </button>
      ))}
    </>
  );
}
