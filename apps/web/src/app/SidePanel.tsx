import { Suspense, lazy, useEffect, useRef, useState, type ReactNode } from "react";
import { FolderTree, GitCompare, Globe, SquareTerminal, X } from "lucide-react";
import type { ClientMessage, FileDiff, GitStatus, StoredEvent, Thread } from "@mugen/contracts";
import { Button, IconButton, Spinner } from "../design/components.tsx";
import type { Listen } from "../useMugen.ts";
import { ChangesPanel } from "./ChangesPanel.tsx";
import { getPrefs, setPrefs, usePrefs } from "./prefs.ts";

const FilesTab = lazy(() => import("./FilesTab.tsx"));
const TerminalTab = lazy(() => import("./TerminalTab.tsx"));
const BrowserTab = lazy(() => import("./BrowserTab.tsx"));

export type PanelTab = "review" | "files" | "terminal" | "browser";

export const PANEL_TABS: { id: PanelTab; label: string; icon: ReactNode }[] = [
  { id: "review", label: "Review", icon: <GitCompare size={14} /> },
  { id: "files", label: "Files", icon: <FolderTree size={14} /> },
  { id: "terminal", label: "Terminal", icon: <SquareTerminal size={14} /> },
  { id: "browser", label: "Browser", icon: <Globe size={14} /> },
];

/** The thread's shell on the server: one per thread, kept while the thread exists. */
export const threadTerminal = (threadId: string) => `thread:${threadId}`;

const MIN_WIDTH = 340;
const browserKey = (threadId: string) => `mugen.browser.${threadId}`;

/** The panel beside the chat: the thread's changes, files, shell and a browser. */
export function SidePanel(props: {
  thread: Thread;
  tab: PanelTab;
  onTab: (tab: PanelTab) => void;
  onClose: () => void;
  events: StoredEvent[] | undefined;
  git: GitStatus | undefined;
  gitFiles: Record<string, { diff: FileDiff | null; note?: string }>;
  send: (msg: ClientMessage) => void;
  listen: Listen;
}) {
  const { thread, tab, send } = props;
  const width = usePrefs().panelWidth;
  // Tabs stay mounted once shown: the shell and the page keep their state.
  const [seen, setSeen] = useState<Set<PanelTab>>(new Set([tab]));
  const [browserUrl, setBrowserUrl] = useState<string | null>(() => sessionStorage.getItem(browserKey(thread.id)));
  const [found, setFound] = useState<string | null>(null);
  const panel = useRef<HTMLElement>(null);

  useEffect(() => setSeen((s) => (s.has(tab) ? s : new Set([...s, tab]))), [tab]);

  const openUrl = (url: string) => {
    sessionStorage.setItem(browserKey(thread.id), url);
    setBrowserUrl(url);
    props.onTab("browser");
  };

  // Drag the left edge to resize; the width is a device preference.
  const startResize = (e: React.PointerEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const start = getPrefs().panelWidth;
    const max = () => Math.max(MIN_WIDTH, (panel.current?.parentElement?.clientWidth ?? 1200) - 360);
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

  const pane = (id: PanelTab, body: ReactNode) =>
    seen.has(id) && (
      <div className="panel__pane" hidden={tab !== id} key={id}>
        <Suspense
          fallback={
            <p className="panel__note">
              <Spinner />
            </p>
          }
        >
          {body}
        </Suspense>
      </div>
    );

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
        <div className="panel__tabs" role="tablist">
          {PANEL_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              className="panel__tab"
              onClick={() => props.onTab(t.id)}
            >
              {t.icon}
              {t.label}
            </button>
          ))}
        </div>
        <span className="spacer" />
        <IconButton label="Close the panel" size="sm" onClick={props.onClose}>
          <X size={14} />
        </IconButton>
      </header>
      {found && tab === "terminal" && (
        <div className="panel__found">
          <Globe size={13} />
          <span className="panel__found-url">{found}</span>
          <Button size="sm" onClick={() => openUrl(found)}>
            Open in Browser
          </Button>
        </div>
      )}
      <div className="panel__body">
        {pane(
          "review",
          <ChangesPanel thread={thread} events={props.events} status={props.git} files={props.gitFiles} send={send} />,
        )}
        {pane("files", <FilesTab cwd={thread.cwd} send={send} listen={props.listen} />)}
        {pane(
          "terminal",
          <TerminalTab
            terminalId={threadTerminal(thread.id)}
            cwd={thread.cwd}
            active={tab === "terminal"}
            send={send}
            listen={props.listen}
            onUrl={setFound}
          />,
        )}
        {pane("browser", <BrowserTab url={browserUrl} onUrl={openUrl} />)}
      </div>
    </aside>
  );
}
