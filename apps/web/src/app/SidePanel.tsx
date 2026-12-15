import { Suspense, lazy, useEffect, useRef, useState, type ReactNode } from "react";
import { FileDiff as FileDiffIcon, FolderTree, GitCompare, Globe, Plus, SquareTerminal, X } from "lucide-react";
import type { ClientMessage, FileDiff, GitStatus, StoredEvent, Thread } from "@mugen/contracts";
import { IconButton, Kbd, MenuItem, Popover, Spinner } from "../design/components.tsx";
import type { Listen } from "../useMugen.ts";
import { ChangesPanel } from "./ChangesPanel.tsx";
import DiffTab from "./DiffTab.tsx";
import { draftPaths, useDrafts } from "./drafts.ts";
import { getPrefs, setPrefs, usePrefs } from "./prefs.ts";
import {
  addTab,
  closeTab,
  dropTarget,
  moveTab,
  openDiff,
  openFile,
  openUrl,
  shiftTab,
  tabLabel,
  terminalIdFor,
  updateTab,
  type PanelKind,
  type PanelState,
  type PanelTab,
} from "./panelTabs.ts";

const FilesTab = lazy(() => import("./FilesTab.tsx"));
const TerminalTab = lazy(() => import("./TerminalTab.tsx"));
const BrowserTab = lazy(() => import("./BrowserTab.tsx"));

export const KIND_ICONS: Record<PanelKind, (size: number) => ReactNode> = {
  review: (s) => <GitCompare size={s} />,
  files: (s) => <FolderTree size={s} />,
  terminal: (s) => <SquareTerminal size={s} />,
  browser: (s) => <Globe size={s} />,
  diff: (s) => <FileDiffIcon size={s} />,
};

/** What the + menu offers; Review and Files come forward when already open. */
const NEW_TABS: { kind: PanelKind; label: string; hint?: string }[] = [
  { kind: "terminal", label: "Terminal", hint: "Ctrl+Shift+`" },
  { kind: "browser", label: "Browser" },
  { kind: "files", label: "Files" },
  { kind: "review", label: "Review" },
];

const MIN_WIDTH = 340;

/** The panel beside the chat: the thread's tabs (review, files, terminals, browsers). */
export function SidePanel(props: {
  thread: Thread;
  state: PanelState;
  onState: (update: (state: PanelState) => PanelState) => void;
  onClose: () => void;
  events: StoredEvent[] | undefined;
  git: GitStatus | undefined;
  gitFiles: Record<string, { diff: FileDiff | null; note?: string }>;
  send: (msg: ClientMessage) => void;
  listen: Listen;
}) {
  const { thread, state, onState, send } = props;
  const width = usePrefs().panelWidth;
  const [menu, setMenu] = useState(false);
  // Tabs stay mounted once shown: shells and pages keep their state.
  const [seen, setSeen] = useState<Set<string>>(new Set(state.active ? [state.active] : []));
  const panel = useRef<HTMLElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  // The tab being dragged, and the tab it would land before (null: the end; undefined: where it is).
  const [drag, setDrag] = useState<{ id: string; before: string | null | undefined } | null>(null);
  // A tab moved with the keyboard keeps the focus after the strip re-renders.
  const refocus = useRef<string | null>(null);
  useEffect(() => {
    if (!refocus.current) return;
    strip.current?.querySelector<HTMLElement>(`[data-tab-id="${refocus.current}"]`)?.focus();
    refocus.current = null;
  }, [state.tabs]);

  // Drag a tab along the strip with the pointer (not HTML drag and drop,
  // which would let a tab's name be dropped into the message box as text).
  const latest = useRef(state);
  latest.current = state;
  const startDrag = (e: React.PointerEvent, id: string) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest(".panel__tab-close")) return;
    const startX = e.clientX;
    const el = e.currentTarget as HTMLElement;
    const pointer = e.pointerId;
    let started = false;
    const targetAt = (ev: PointerEvent) => {
      const edges = [...(strip.current?.querySelectorAll<HTMLElement>(".panel__tab") ?? [])].map((tabEl) => {
        const r = tabEl.getBoundingClientRect();
        return { id: tabEl.dataset.tabId ?? "", left: r.left, right: r.right };
      });
      // Above or below the strip, the tab stays where it is.
      const box = strip.current?.getBoundingClientRect();
      const inside = box && ev.clientY >= box.top - 24 && ev.clientY <= box.bottom + 24;
      return inside ? dropTarget(latest.current, id, ev.clientX, edges) : undefined;
    };
    const move = (ev: PointerEvent) => {
      if (!started) {
        if (Math.abs(ev.clientX - startX) < 5) return;
        started = true;
        document.body.classList.add("dragging-tab");
        // Keeps the events coming over a browser tab's page, which would swallow them.
        try {
          el.setPointerCapture(pointer);
        } catch {
          // The pointer is already gone; pointerup ends the drag.
        }
      }
      setDrag({ id, before: targetAt(ev) });
    };
    const end = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      document.body.classList.remove("dragging-tab");
      const before = started && ev.type === "pointerup" ? targetAt(ev) : undefined;
      if (before !== undefined) onState((s) => moveTab(s, id, before));
      setDrag(null);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  };

  useEffect(() => {
    if (state.active) setSeen((s) => (s.has(state.active!) ? s : new Set([...s, state.active!])));
    // Bring the shown tab into view in a long strip.
    strip.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [state.active]);

  const add = (kind: PanelKind) => {
    setMenu(false);
    if (kind === "review") send({ t: "git.status", threadId: thread.id });
    onState((s) => addTab(s, kind));
  };

  useDrafts();
  const edits = draftPaths(thread.cwd).length;

  const close = (tab: PanelTab) => {
    if (tab.kind === "terminal") send({ t: "terminal.close", terminalId: terminalIdFor(thread.id, tab) });
    if (state.tabs.length === 1) props.onClose();
    onState((s) => closeTab(s, tab.id));
  };

  // Drag the left edge to resize; the width is a device preference.
  const startResize = (e: React.PointerEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const start = getPrefs().panelWidth;
    const max = () => Math.max(MIN_WIDTH, (panel.current?.parentElement?.clientWidth ?? 1200) - 380);
    const move = (ev: PointerEvent) => setPrefs({ panelWidth: Math.round(Math.min(max(), Math.max(MIN_WIDTH, start + startX - ev.clientX))) });
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      document.body.classList.remove("resizing");
    };
    document.body.classList.add("resizing");
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const body = (tab: PanelTab): ReactNode => {
    switch (tab.kind) {
      case "review":
        return (
          <ChangesPanel
            thread={thread}
            events={props.events}
            status={props.git}
            files={props.gitFiles}
            send={send}
            onOpenFile={(ref) => onState((s) => openFile(s, ref.path, ref.line))}
            onOpenDiff={(path) => onState((s) => openDiff(s, path))}
          />
        );
      case "diff":
        return (
          <DiffTab
            thread={thread}
            path={tab.path ?? ""}
            status={props.git}
            files={props.gitFiles}
            events={props.events}
            send={send}
            onOpenFile={(ref) => onState((s) => openFile(s, ref.path, ref.line))}
          />
        );
      case "files":
        return (
          <FilesTab
            cwd={thread.cwd}
            send={send}
            listen={props.listen}
            path={tab.path}
            line={tab.line}
            reveal={tab.seq}
            find={tab.find}
            onPath={(path) => onState((s) => updateTab(s, tab.id, { path: path ?? undefined, line: undefined }))}
            onOpen={(path, line) => onState((s) => openFile(s, path, line))}
            onChanged={() => send({ t: "git.status", threadId: thread.id })}
          />
        );
      case "terminal":
        return (
          <TerminalTab
            terminalId={terminalIdFor(thread.id, tab)}
            cwd={thread.cwd}
            active={state.active === tab.id}
            send={send}
            listen={props.listen}
            onOpenUrl={(url) => onState((s) => openUrl(s, url))}
          />
        );
      case "browser":
        return (
          <BrowserTab
            url={tab.url ?? null}
            onUrl={(url) => onState((s) => updateTab(s, tab.id, { url }))}
            onTitle={(title) => onState((s) => updateTab(s, tab.id, { title }))}
          />
        );
    }
  };

  return (
    <aside className="panel" ref={panel} style={{ width }} aria-label="Side panel">
      <div
        className="panel__resize"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize the panel"
        onPointerDown={startResize}
        onDoubleClick={() => setPrefs({ panelWidth: 520 })}
      />
      <header className="panel__head">
        <div className="panel__tabs" role="tablist" ref={strip}>
          {state.tabs.map((tab, i) => {
            const label = tabLabel(tab);
            const selected = state.active === tab.id;
            const last = i === state.tabs.length - 1;
            const marker = drag && drag.before !== undefined ? (drag.before === tab.id ? "before" : drag.before === null && last ? "after" : undefined) : undefined;
            return (
              <div
                key={tab.id}
                className="panel__tab"
                data-selected={selected}
                data-tab-id={tab.id}
                data-dragging={drag?.id === tab.id || undefined}
                data-drop={marker}
                onPointerDown={(e) => startDrag(e, tab.id)}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  aria-keyshortcuts="Control+Shift+PageUp Control+Shift+PageDown"
                  className="panel__tab-main"
                  data-tab-id={tab.id}
                  title={tab.url ?? label}
                  onClick={() => onState((s) => ({ ...s, active: tab.id }))}
                  onAuxClick={(e) => e.button === 1 && close(tab)}
                  onKeyDown={(e) => {
                    if (!e.ctrlKey || !e.shiftKey || (e.key !== "PageUp" && e.key !== "PageDown")) return;
                    e.preventDefault();
                    refocus.current = tab.id;
                    onState((s) => shiftTab(s, tab.id, e.key === "PageUp" ? -1 : 1));
                  }}
                >
                  {KIND_ICONS[tab.kind](13)}
                  <span className="panel__tab-label">{label}</span>
                  {tab.kind === "files" && edits > 0 && <span className="files__edited" aria-label="Unsaved changes" />}
                </button>
                <button type="button" className="panel__tab-close" aria-label={`Close ${label}`} onClick={() => close(tab)}>
                  <X size={12} />
                </button>
              </div>
            );
          })}
        </div>
        <Popover
          open={menu}
          onClose={() => setMenu(false)}
          align="end"
          width={220}
          trigger={
            <IconButton label="New tab" size="sm" aria-expanded={menu} onClick={() => setMenu(!menu)}>
              <Plus size={14} />
            </IconButton>
          }
        >
          {NEW_TABS.map((t) => (
            <MenuItem
              key={t.kind}
              icon={KIND_ICONS[t.kind](14)}
              label={t.label}
              hint={t.hint ? <Kbd>{t.hint}</Kbd> : undefined}
              onSelect={() => add(t.kind)}
            />
          ))}
        </Popover>
        <span className="spacer" />
        <IconButton label="Close the panel" size="sm" onClick={props.onClose}>
          <X size={14} />
        </IconButton>
      </header>
      <div className="panel__body">
        {state.tabs.length === 0 && (
          <div className="panel__empty">
            <p>Open a tab</p>
            <div className="panel__empty-actions">
              {NEW_TABS.map((t) => (
                <button key={t.kind} type="button" className="panel__empty-action" onClick={() => add(t.kind)}>
                  {KIND_ICONS[t.kind](16)}
                  {t.label}
                </button>
              ))}
            </div>
          </div>
        )}
        {state.tabs
          .filter((tab) => seen.has(tab.id) || tab.id === state.active)
          .map((tab) => (
            <div className="panel__pane" hidden={state.active !== tab.id} key={tab.id}>
              <Suspense
                fallback={
                  <p className="panel__note">
                    <Spinner />
                  </p>
                }
              >
                {body(tab)}
              </Suspense>
            </div>
          ))}
      </div>
    </aside>
  );
}
