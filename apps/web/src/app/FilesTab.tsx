import { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, CaseSensitive, FilePlus, FileText, FolderPlus, Pencil, RefreshCw, RotateCcw, TextSearch, WrapText } from "lucide-react";
import type { ClientMessage, FileChange, GrepMatch, ServerMessage } from "@mugen/contracts";
import { Button, IconButton, Input, Spinner } from "../design/components.tsx";
import type { Listen } from "../useMugen.ts";
import { draftKept, draftPaths, dropDrafts, eolOf, getDraft, moveDrafts, sameText, setDraft, underPath, useDrafts, withEol } from "./drafts.ts";
import { buildTree, filterFiles } from "./fileTree.ts";
import { foundSummary, groupMatches, markRanges, MIN_QUERY } from "./findInFiles.ts";
import { Dir, NameInput, Row, type Naming, type RowActions } from "./TreeRows.tsx";

const CodeView = lazy(() => import("../design/CodeView.tsx").then((m) => ({ default: m.CodeView })));

// The thread's folder: its files as a tree (git's list in a repository, so
// ignored files stay out), and one file at a time, which Edit turns into an
// editor. Unsaved edits are kept as drafts (drafts.ts, in localStorage, so
// they outlast a restart) until saved or discarded; a save names the version
// it started from, so a file that changed on disk meanwhile (an agent's edit,
// say) is never overwritten unasked. The bar's search finds files by name, or
// with "Search inside files" the lines that contain the text (files.grep),
// grouped by file. Files and folders are added, renamed and deleted (to the
// system's trash) from the tree (files.change).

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
let changes = 0;

/** What the system calls its trash, for the delete question. */
const TRASH = typeof navigator !== "undefined" && /Windows/.test(navigator.userAgent) ? "Recycle Bin" : "trash";
const parentOf = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");
/** Every folder above `path`, outermost first. */
const foldersAbove = (path: string) => path.split("/").slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join("/"));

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
  /** Changes on every Ctrl+Shift+F request: switches to "Search inside files" and focuses the search box. */
  find?: number;
  onPath: (path: string | null) => void;
  /** Shows a file at a line, for search results. */
  onOpen?: (path: string, line?: number) => void;
  /** After the tab changed something on disk (a save, a new file, a rename, a delete), e.g. to read git status again. */
  onChanged?: () => void;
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
  const [inside, setInside] = useState(Boolean(props.find));
  const [needle, setNeedle] = useState("");
  const [matchCase, setMatchCase] = useState(false);
  const [found, setFound] = useState<Found | null>(null);
  const [searching, setSearching] = useState(false);
  const grepId = useRef<string | null>(null);
  const searchBox = useRef<HTMLInputElement>(null);
  const lastFind = useRef(0);
  const focusFind = useRef(false);
  const [naming, setNaming] = useState<Naming | null>(null);
  const [changing, setChanging] = useState(false);
  const [changeError, setChangeError] = useState<string | null>(null);
  /** Folders made here that hold no file yet: the list from the server can't show them. */
  const [made, setMade] = useState<string[]>([]);
  const changeId = useRef<string | null>(null);
  /** A file just made, to open for editing once it is read. */
  const editNext = useRef<string | null>(null);
  const onChanged = useRef(props.onChanged);
  onChanged.current = props.onChanged;
  const answered = useRef<(msg: Extract<ServerMessage, { t: "files.changed" }>) => void>(() => {});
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
        if (msg.t === "files.changed" && msg.requestId === changeId.current) {
          changeId.current = null;
          setChanging(false);
          answered.current(msg);
        }
        if (msg.t === "file.content" && msg.cwd === cwd) {
          const { t: _, ...shown } = msg;
          setFile(msg.text === null ? shown : { ...shown, base: msg.text });
          if (msg.path === editNext.current) {
            editNext.current = null;
            if (msg.text !== null && !msg.readOnly) setEditing(true);
          }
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
          onChanged.current?.();
        }
      }),
    [cwd, listen],
  );

  /** Asks for the list again; `quiet` keeps the old one showing meanwhile. */
  const refresh = (quiet = false) => {
    if (!quiet) setFiles(null);
    send({ t: "files.list", cwd });
  };
  useEffect(() => {
    refresh();
    setNaming(null);
    setMade([]);
    setChangeError(null);
  }, [cwd]); // eslint-disable-line react-hooks/exhaustive-deps

  const change = (c: FileChange) => {
    const id = `change-${++changes}`;
    changeId.current = id;
    setNaming(null);
    setChanging(true);
    setChangeError(null);
    send({ t: "files.change", requestId: id, cwd, change: c });
  };
  // Kept in a ref, so the listener (set up once per folder) sees this render's state.
  answered.current = (msg) => {
    const c = msg.change;
    if (msg.noTrash && c.op === "delete" && !c.permanent) {
      if (confirm(`There's no trash Mugen can use on this system. Delete ${c.path} for good? This can't be undone.`)) {
        change({ ...c, permanent: true });
      }
      return;
    }
    if (msg.error) return setChangeError(msg.error);
    const at = msg.path ?? "";
    const moved = (p: string, from: string) => (underPath(p, from) ? at + p.slice(from.length) : p);
    if (c.op === "create") {
      setOpen((o) => new Set([...o, ...foldersAbove(at)]));
      if (c.folder) setMade((m) => [...m, at]);
      else {
        editNext.current = at;
        setPath(at);
      }
    } else if (c.op === "rename") {
      moveDrafts(cwd, c.from, at);
      setOpen((o) => new Set([...o].map((p) => moved(p, c.from)).concat(foldersAbove(at))));
      setMade((m) => m.map((p) => moved(p, c.from)));
    } else {
      dropDrafts(cwd, c.path);
      setOpen((o) => new Set([...o].filter((p) => !underPath(p, c.path))));
      setMade((m) => m.filter((p) => !underPath(p, c.path)));
    }
    refresh(true);
    onChanged.current?.();
  };

  const actions: RowActions = {
    naming,
    onName: (n) => {
      setChangeError(null);
      // A new file or folder is typed in the tree, inside its open folder.
      if (n?.op === "create") {
        setQuery("");
        if (n.parent) setOpen((o) => new Set([...o, n.parent, ...foldersAbove(n.parent)]));
      }
      setNaming(n);
    },
    onNamed: (name) => {
      if (!naming) return;
      const clean = name.trim().replace(/\\/g, "/");
      if (naming.op === "create") {
        change({ op: "create", path: naming.parent ? `${naming.parent}/${clean}` : clean, folder: naming.folder });
      } else {
        const parent = parentOf(naming.path);
        change({ op: "rename", from: naming.path, to: parent ? `${parent}/${clean}` : clean });
      }
    },
    onDelete: (p, folder) => {
      const unsaved = draftPaths(cwd).some((d) => underPath(d, p));
      const what = folder ? `the folder ${p} and everything in it` : p;
      if (!confirm(`Move ${what} to the ${TRASH}?${unsaved ? " Its unsaved changes will be lost." : ""}`)) return;
      change({ op: "delete", path: p });
    },
  };

  // Ctrl+Shift+F: enter "Search inside files" and focus the search box.
  useEffect(() => {
    if (!props.find) {
      lastFind.current = 0;
      return;
    }
    if (props.find === lastFind.current) return;
    lastFind.current = props.find;
    focusFind.current = true;
    setInside(true);
    setNaming(null);
  }, [props.find]);
  useEffect(() => {
    if (!focusFind.current || path || !inside) return;
    focusFind.current = false;
    searchBox.current?.focus();
    searchBox.current?.select();
  }, [props.find, path, inside]);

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

  const tree = useMemo(() => (files ? buildTree(files, made) : null), [files, made]);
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
        {!inside && (
          <>
            <IconButton label="New file" size="sm" onClick={() => actions.onName({ op: "create", parent: "", folder: false })}>
              <FilePlus size={14} />
            </IconButton>
            <IconButton label="New folder" size="sm" onClick={() => actions.onName({ op: "create", parent: "", folder: true })}>
              <FolderPlus size={14} />
            </IconButton>
          </>
        )}
        <IconButton
          label="Search inside files (Ctrl+Shift+F)"
          size="sm"
          aria-pressed={inside}
          aria-keyshortcuts="Control+Shift+F"
          onClick={lookInside}
        >
          <TextSearch size={14} />
        </IconButton>
        {changing ? (
          <span className="files__busy" role="status" aria-label="Working">
            <Spinner />
          </span>
        ) : (
          <IconButton label={inside ? "Search again" : "List the files again"} size="sm" onClick={() => (inside ? grep() : refresh())}>
            <RefreshCw size={14} />
          </IconButton>
        )}
      </div>
      {changeError && !inside && (
        <div className="files__problem" role="alert">
          <span>{changeError}</span>
        </div>
      )}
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
          {files?.length === 0 && !error && !naming && made.length === 0 && <p className="files__note">No files here.</p>}
          {matches
            ? matches.map((f) =>
                naming?.op === "rename" && naming.path === f ? (
                  <NameInput key={f} folder={false} initial={f.slice(f.lastIndexOf("/") + 1)} label={`New name for ${f}`} actions={actions} />
                ) : (
                  <Row key={f} path={f} folder={false} actions={actions}>
                    <button type="button" className="files__item" onClick={() => setPath(f)} title={f}>
                      <FileText size={14} />
                      <span className="files__name">{f.slice(f.lastIndexOf("/") + 1)}</span>
                      {edited.has(f) && <span className="files__edited" aria-label="Unsaved changes" />}
                      <span className="files__dir">{f.includes("/") ? f.slice(0, f.lastIndexOf("/")) : ""}</span>
                    </button>
                  </Row>
                ),
              )
            : tree && <Dir dir={tree} depth={0} open={open} edited={edited} onToggle={toggle} onFile={setPath} actions={actions} />}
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
