import { useEffect, useRef, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { ChevronRight, FilePlus, FileText, Folder, FolderPlus, Pencil, Trash2 } from "lucide-react";
import { IconButton, Input } from "../design/components.tsx";
import type { TreeDir } from "./fileTree.ts";

// The Files tab's rows, with what can be done to each: a new file or folder
// inside a folder, rename (F2) and delete (Delete). Names are typed in place.

/** A name being typed: a new file or folder inside `parent` ("" is the top), or a new name for `path`. */
export type Naming = { op: "create"; parent: string; folder: boolean } | { op: "rename"; path: string; folder: boolean };

export type RowActions = {
  naming: Naming | null;
  /** Starts typing a name, or with null stops. */
  onName: (naming: Naming | null) => void;
  /** The name typed for the current naming. */
  onNamed: (name: string) => void;
  onDelete: (path: string, folder: boolean) => void;
};

const indentOf = (depth: number) => ({ paddingInlineStart: `calc(var(--space-2) + ${depth} * var(--space-4))` });

export function Dir(props: {
  dir: TreeDir;
  depth: number;
  open: Set<string>;
  /** Files with unsaved edits. */
  edited: Set<string>;
  onToggle: (path: string) => void;
  onFile: (path: string) => void;
  actions: RowActions;
}) {
  const { dir, depth, actions } = props;
  const naming = actions.naming;
  const indent = indentOf(depth);
  return (
    <>
      {naming?.op === "create" && naming.parent === dir.path && (
        <NameInput depth={depth} folder={naming.folder} initial="" label={naming.folder ? "New folder name" : "New file name"} actions={actions} />
      )}
      {dir.dirs.map((d) => {
        const expanded = props.open.has(d.path);
        return (
          <div key={d.path} role="treeitem" aria-expanded={expanded}>
            {naming?.op === "rename" && naming.path === d.path ? (
              <NameInput depth={depth} folder initial={d.name} label={`New name for ${d.path}`} actions={actions} />
            ) : (
              <Row path={d.path} folder actions={actions}>
                <button type="button" className="files__item" style={indent} onClick={() => props.onToggle(d.path)} onKeyDown={keys(d.path, true, actions)}>
                  <ChevronRight size={13} className="files__chevron" />
                  <Folder size={14} />
                  <span className="files__name">{d.name}</span>
                </button>
              </Row>
            )}
            {expanded && <Dir {...props} dir={d} depth={depth + 1} />}
          </div>
        );
      })}
      {dir.files.map((f) =>
        naming?.op === "rename" && naming.path === f.path ? (
          <NameInput key={f.path} depth={depth} folder={false} initial={f.name} label={`New name for ${f.path}`} actions={actions} />
        ) : (
          <div key={f.path} role="treeitem">
            <Row path={f.path} folder={false} actions={actions}>
              <button
                type="button"
                className="files__item files__tree-file"
                style={{ "--depth": depth } as CSSProperties}
                onClick={() => props.onFile(f.path)}
                onKeyDown={keys(f.path, false, actions)}
              >
                <FileText size={14} />
                <span className="files__name">{f.name}</span>
                {props.edited.has(f.path) && <span className="files__edited" aria-label="Unsaved changes" />}
              </button>
            </Row>
          </div>
        ),
      )}
    </>
  );
}

/** F2 renames and Delete deletes the focused row. */
const keys = (path: string, folder: boolean, actions: RowActions) => (e: KeyboardEvent) => {
  if (e.key === "F2") {
    e.preventDefault();
    actions.onName({ op: "rename", path, folder });
  } else if (e.key === "Delete") {
    e.preventDefault();
    actions.onDelete(path, folder);
  }
};

/** A row and the buttons that show on hover or focus: new file and folder (folders only), rename, delete. */
export function Row(props: { path: string; folder: boolean; actions: RowActions; children: ReactNode }) {
  const { path, folder, actions } = props;
  return (
    <div className="files__row">
      {props.children}
      <span className="files__actions">
        {folder && (
          <>
            <IconButton label={`New file in ${path}`} size="sm" onClick={() => actions.onName({ op: "create", parent: path, folder: false })}>
              <FilePlus size={13} />
            </IconButton>
            <IconButton label={`New folder in ${path}`} size="sm" onClick={() => actions.onName({ op: "create", parent: path, folder: true })}>
              <FolderPlus size={13} />
            </IconButton>
          </>
        )}
        <IconButton label={`Rename ${path} (F2)`} size="sm" onClick={() => actions.onName({ op: "rename", path, folder })}>
          <Pencil size={13} />
        </IconButton>
        <IconButton label={`Delete ${path} (Delete)`} size="sm" onClick={() => actions.onDelete(path, folder)}>
          <Trash2 size={13} />
        </IconButton>
      </span>
    </div>
  );
}

/** Where a name is typed: Enter keeps it, Escape or leaving the box drops it. A rename starts with the name before its extension selected. */
export function NameInput(props: {
  /** How deep in the tree; none for the flat list of matches. */
  depth?: number;
  folder: boolean;
  initial: string;
  label: string;
  actions: RowActions;
}) {
  const box = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    el.focus();
    const dot = props.folder ? -1 : props.initial.lastIndexOf(".");
    el.setSelectionRange(0, dot > 0 ? dot : props.initial.length);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const finish = (name: string | null) => {
    if (done.current) return;
    done.current = true;
    if (name === null || !name.trim() || name === props.initial) props.actions.onName(null);
    else props.actions.onNamed(name);
  };
  return (
    <div
      className={props.depth === undefined ? "files__item files__naming" : "files__item files__naming files__tree-file"}
      style={props.depth === undefined ? undefined : ({ "--depth": props.depth } as CSSProperties)}
    >
      {props.folder ? <Folder size={14} /> : <FileText size={14} />}
      <Input
        ref={box}
        defaultValue={props.initial}
        aria-label={props.label}
        placeholder={props.folder ? "Folder name" : "File name"}
        onKeyDown={(e) => {
          if (e.key === "Enter") finish(e.currentTarget.value);
          if (e.key === "Escape") finish(null);
          e.stopPropagation();
        }}
        onBlur={() => finish(null)}
      />
    </div>
  );
}
