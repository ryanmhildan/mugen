import { useEffect, useMemo } from "react";
import { FileText, RefreshCw } from "lucide-react";
import type { ClientMessage, FileDiff, GitStatus, StoredEvent, Thread } from "@mugen/contracts";
import { DiffView, IconButton, Spinner } from "../design/components.tsx";
import { gitKey } from "../useMugen.ts";
import { folderPath, gitPathInFolder, type FileRef } from "./filePaths.ts";

// One file's changes in a tab of their own. In a repository: the last
// commit against the disk, read again whenever the thread's git status
// changes (which drops the diffs it had). Elsewhere: the edits agents made to
// the file in this thread.

export default function DiffTab(props: {
  thread: Thread;
  /** As git lists it (from the repository's root), or relative to the folder outside a repository. */
  path: string;
  status: GitStatus | undefined;
  files: Record<string, { diff: FileDiff | null; note?: string }>;
  events: StoredEvent[] | undefined;
  send: (msg: ClientMessage) => void;
  onOpenFile?: (ref: FileRef) => void;
}) {
  const { thread, path, status, send } = props;
  const repo = status?.repo === true;
  const file = repo ? props.files[gitKey(thread.id, path)] : undefined;
  const missing = repo && !file;

  // Asked again whenever the answer is gone: at first, and after each new git status.
  useEffect(() => {
    if (missing) send({ t: "git.file", threadId: thread.id, path });
  }, [missing, thread.id, path, send]);

  const edits = useMemo(() => (repo ? [] : agentEdits(props.events, thread.cwd, path)), [repo, props.events, thread.cwd, path]);

  const inFolder = repo ? gitPathInFolder(path, status?.prefix) : path;
  const gone = repo && !exists(status, path);
  const openFile = props.onOpenFile && inFolder && !gone ? () => props.onOpenFile!({ path: inFolder }) : undefined;

  return (
    <div className="difftab">
      <div className="files__bar">
        <span className="files__path" title={path}>
          {path}
        </span>
        <span className="spacer" />
        {openFile && (
          <IconButton label="Open the file in Files" size="sm" onClick={openFile}>
            <FileText size={14} />
          </IconButton>
        )}
        {repo && (
          <IconButton label="Read the changes again" size="sm" onClick={() => send({ t: "git.file", threadId: thread.id, path })}>
            <RefreshCw size={14} />
          </IconButton>
        )}
      </div>
      <div className="difftab__body">
        {!status && (
          <p className="files__note">
            <Spinner /> Reading git status…
          </p>
        )}
        {repo && !file && (
          <p className="files__note">
            <Spinner /> Reading the changes…
          </p>
        )}
        {file?.note && <p className="files__note">{file.note}</p>}
        {file?.diff &&
          (file.diff.oldText === file.diff.newText ? (
            <p className="files__note">No changes since the last commit.</p>
          ) : (
            <DiffView path={file.diff.path} oldText={file.diff.oldText} newText={file.diff.newText} maxLines={5000} onOpen={openFile} />
          ))}
        {status && !repo && edits.length === 0 && <p className="files__note">No edits to this file in this thread.</p>}
        {edits.map((d, i) => (
          <DiffView key={i} path={path} oldText={d.oldText} newText={d.newText} maxLines={5000} onOpen={openFile} />
        ))}
      </div>
    </div>
  );
}

/** Whether git still lists the file as anything but deleted. */
function exists(status: GitStatus | undefined, path: string): boolean {
  const entry = status?.files.find((f) => f.path === path);
  return !entry || !entry.code.includes("D");
}

/** Outside a repository: the agents' edits to one file, in order, from the transcript. */
function agentEdits(events: StoredEvent[] | undefined, cwd: string, path: string): FileDiff[] {
  const results = new Map<string, FileDiff[] | undefined>();
  for (const e of events ?? []) if (e.event.kind === "tool_result") results.set(e.event.toolId, e.event.diffs);
  const out: FileDiff[] = [];
  for (const e of events ?? []) {
    if (e.event.kind !== "tool_call") continue;
    for (const d of results.get(e.event.toolId) ?? e.event.diffs ?? []) if (folderPath(d.path, cwd)?.path === path) out.push(d);
  }
  return out;
}
