import { useMemo, useState } from "react";
import { ArrowUpRight, ChevronRight, FileDiff as FileDiffIcon, GitBranch, GitMerge, RefreshCw, X } from "lucide-react";
import type { ClientMessage, FileDiff, GitStatus, StoredEvent, Thread } from "@mugen/contracts";
import { Button, DiffView, IconButton, Input, Spinner } from "../design/components.tsx";
import { gitKey } from "../useMugen.ts";
import { folderPath, gitPathInFolder, type FileRef } from "./filePaths.ts";
import { relativePaths } from "./format.ts";

const CODE_LABELS: Record<string, string> = { M: "Modified", A: "Added", D: "Deleted", R: "Renamed", "?": "New", U: "Conflict" };

/** One letter for a porcelain XY code: the working copy wins over the index. */
function codeLetter(code: string): string {
  if (code === "??") return "?";
  const c = code[1] !== " " ? code[1] : code[0];
  return c in CODE_LABELS ? c : "M";
}

/** The edits agents made in this thread, by file, from the transcript. */
function threadEdits(events: StoredEvent[] | undefined): Map<string, FileDiff[]> {
  const results = new Map<string, FileDiff[] | undefined>();
  for (const e of events ?? []) if (e.event.kind === "tool_result") results.set(e.event.toolId, e.event.diffs);
  const byFile = new Map<string, FileDiff[]>();
  for (const e of events ?? []) {
    if (e.event.kind !== "tool_call") continue;
    const result = results.get(e.event.toolId);
    for (const d of result ?? e.event.diffs ?? []) byFile.set(d.path, [...(byFile.get(d.path) ?? []), d]);
  }
  return byFile;
}

/** Changed files in the thread's folder, their diffs, and a commit box. */
export function ChangesPanel(props: {
  thread: Thread;
  events: StoredEvent[] | undefined;
  status: GitStatus | undefined;
  files: Record<string, { diff: FileDiff | null; note?: string }>;
  send: (msg: ClientMessage) => void;
  onClose?: () => void;
  /** Opens a file of the thread's folder, e.g. in the Files tab. */
  onOpenFile?: (ref: FileRef) => void;
  /** Opens a file's changes in a tab of their own, by its path as git lists it. */
  onOpenDiff?: (path: string) => void;
}) {
  const { thread, status, send } = props;
  const [open, setOpen] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const relative = (t: string) => relativePaths(t, thread.cwd);
  const { onOpenFile } = props;
  /** Opens a file git lists, when it is in the thread's folder and still on disk. */
  const opener = (path: string, deleted: boolean) => {
    const inFolder = onOpenFile && !deleted ? gitPathInFolder(path, status?.prefix) : null;
    return inFolder ? () => onOpenFile!({ path: inFolder }) : undefined;
  };

  const edits = useMemo(() => threadEdits(props.events), [props.events]);

  const toggle = (path: string) => {
    if (open === path) return setOpen(null);
    setOpen(path);
    send({ t: "git.file", threadId: thread.id, path });
  };

  /** Outside git: an edit's path as the agent gave it, when it is in the thread's folder. */
  const editOpener = (path: string) => {
    const ref = onOpenFile ? folderPath(path, thread.cwd) : null;
    return ref ? () => onOpenFile!(ref) : undefined;
  };

  return (
    <div className="changes" aria-label="Changes">
      <header className="changes__head">
        <GitBranch size={15} />
        <span className="changes__branch">
          {status?.repo ? (status.branch ?? "detached") : "Changes"}
          {status?.ahead ? <span className="changes__sync"> ↑{status.ahead}</span> : null}
          {status?.behind ? <span className="changes__sync"> ↓{status.behind}</span> : null}
        </span>
        <span className="spacer" />
        <IconButton label="Refresh" size="sm" onClick={() => send({ t: "git.status", threadId: thread.id })}>
          <RefreshCw size={14} />
        </IconButton>
        {props.onClose && (
          <IconButton label="Close changes" size="sm" onClick={props.onClose}>
            <X size={14} />
          </IconButton>
        )}
      </header>

      {!status && (
        <p className="changes__note">
          <Spinner /> Reading git status…
        </p>
      )}

      {status?.repo && (
        <>
          {status.files.length === 0 ? (
            <p className="changes__note">No uncommitted changes.</p>
          ) : (
            <ul className="changes__list">
              {status.files.map((f) => {
                const letter = codeLetter(f.code);
                const file = props.files[gitKey(thread.id, f.path)];
                const openFile = opener(f.path, letter === "D");
                return (
                  <li key={f.path}>
                    <div className="changes__row">
                      <button
                        type="button"
                        className="changes__file"
                        aria-expanded={open === f.path}
                        onClick={() => toggle(f.path)}
                        title={CODE_LABELS[letter]}
                      >
                        <ChevronRight size={13} className="tool__chevron" />
                        <span className={`changes__code changes__code--${letter === "?" ? "new" : letter}`}>{letter}</span>
                        <span className="changes__path">{f.path}</span>
                      </button>
                      {props.onOpenDiff && (
                        <button
                          type="button"
                          className="tool__open"
                          aria-label={`Open the changes to ${f.path} in a tab`}
                          title={`Open the changes to ${f.path} in a tab`}
                          onClick={() => props.onOpenDiff!(f.path)}
                        >
                          <FileDiffIcon size={13} />
                        </button>
                      )}
                      {openFile && (
                        <button
                          type="button"
                          className="tool__open"
                          aria-label={`Open ${f.path} in Files`}
                          title={`Open ${f.path} in Files`}
                          onClick={openFile}
                        >
                          <ArrowUpRight size={13} />
                        </button>
                      )}
                    </div>
                    {open === f.path && (
                      <div className="changes__diff">
                        {!file && <Spinner />}
                        {file?.note && <p className="changes__note">{file.note}</p>}
                        {file?.diff && (
                          <DiffView path={file.diff.path} oldText={file.diff.oldText} newText={file.diff.newText} onOpen={openFile} />
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          <form
            className="changes__commit"
            onSubmit={(e) => {
              e.preventDefault();
              send({ t: "git.commit", threadId: thread.id, message });
              setMessage("");
            }}
          >
            <Input
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Commit message"
              aria-label="Commit message"
            />
            <Button
              type="submit"
              size="sm"
              variant="primary"
              disabled={!message.trim() || status.files.length === 0 || thread.running}
            >
              Commit all
            </Button>
          </form>
          <p className="changes__hint">Commits every change in the folder (git add -A). Pushing stays with you.</p>
          {thread.worktree && status.worktree && (
            <MergeBox thread={thread} status={status} send={send} />
          )}
        </>
      )}

      {status && !status.repo && (
        <>
          <p className="changes__note">This folder is not a git repository. These are the edits agents made in this thread.</p>
          {edits.size === 0 && <p className="changes__note">No edits yet.</p>}
          {[...edits].map(([path, diffs]) => (
            <div key={path} className="changes__diff">
              {diffs.map((d, i) => (
                <DiffView
                  key={i}
                  path={relative(d.path)}
                  oldText={d.oldText}
                  newText={d.newText}
                  maxLines={120}
                  onOpen={editOpener(d.path)}
                />
              ))}
            </div>
          ))}
        </>
      )}
    </div>
  );
}

/** For a thread in its own worktree: merge its branch into the branch it came from. */
function MergeBox(props: { thread: Thread; status: GitStatus; send: (msg: ClientMessage) => void }) {
  const { thread, status } = props;
  const base = status.worktree?.base;
  const unmerged = status.worktree?.unmerged ?? 0;
  const dirty = status.files.length > 0;
  const plural = unmerged === 1 ? "commit" : "commits";
  return (
    <div className="changes__merge">
      <p className="changes__note">
        {!base
          ? "This worktree was made from a detached HEAD, so there is no branch to merge into."
          : unmerged === 0
            ? `${base} has every commit of ${thread.worktree!.branch}.`
            : `${unmerged} ${plural} on ${thread.worktree!.branch} that ${base} doesn't have.`}
      </p>
      {base && (
        <>
          <Button
            size="sm"
            icon={<GitMerge size={14} />}
            disabled={unmerged === 0 || dirty || thread.running}
            onClick={() => props.send({ t: "worktree.merge", threadId: thread.id })}
          >
            Merge into {base}
          </Button>
          <p className="changes__hint">
            {dirty
              ? "Commit the changes above first: only commits are merged."
              : `Merges in the repository's own folder, which needs ${base} checked out and no uncommitted changes. A merge with conflicts is undone.`}
          </p>
        </>
      )}
    </div>
  );
}
