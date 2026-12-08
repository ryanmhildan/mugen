import { useMemo, useState } from "react";
import { Download, Import, PanelLeft, Palette, Plus, Search, Settings } from "lucide-react";
import type { Thread } from "@mugen/contracts";
import { Button, IconButton, Logo, Spinner } from "../design/components.tsx";
import { initials, threadProject, threadTime } from "./format.ts";
import { usePrefs } from "./prefs.ts";
import { useUpdates } from "./updates.ts";

export function Sidebar(props: {
  threads: Thread[];
  activeId: string | null;
  connected: boolean;
  onSelect: (id: string) => void;
  onNew: () => void;
  onImport: () => void;
  onCollapse: () => void;
}) {
  const updates = useUpdates();
  const [query, setQuery] = useState("");
  const { timeFormat } = usePrefs();
  const threads = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return props.threads;
    return props.threads.filter(
      (t) => t.title.toLowerCase().includes(q) || t.cwd.toLowerCase().includes(q),
    );
  }, [props.threads, query]);

  return (
    <aside className="sidebar">
      <div className="sidebar-head">
        <IconButton label="Hide sidebar" onClick={props.onCollapse}>
          <PanelLeft size={16} />
        </IconButton>
        <span className="sidebar-brand">
          <Logo size={18} />
          Mugen
        </span>
      </div>

      <div className="sidebar-actions">
        <button type="button" className="sidebar-action sidebar-action--primary" onClick={props.onNew}>
          <Plus size={16} aria-hidden />
          New thread
        </button>
        <button type="button" className="sidebar-action" onClick={props.onImport}>
          <Import size={16} aria-hidden />
          Import from Claude Code
        </button>
      </div>

      <div className="sidebar-search">
        <Search size={16} aria-hidden />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search threads"
          aria-label="Search threads"
        />
      </div>

      <nav className="thread-list" aria-label="Threads">
        {threads.length > 0 && <div className="sidebar-section">Threads</div>}
        {query && threads.length === 0 && <p className="sidebar-empty">No thread matches.</p>}
        {threads.map((t) => {
          const project = threadProject(t);
          return (
            <button
              key={t.id}
              className="thread-row"
              aria-current={t.id === props.activeId ? "page" : undefined}
              onClick={() => props.onSelect(t.id)}
              title={`${t.title}\n${t.cwd}`}
            >
              <span className="thread-row__tag" aria-hidden>{initials(project)}</span>
              <span className="thread-row__title">{t.title}</span>
              <span className="thread-row__time">
                {t.running ? <Spinner size={10} /> : threadTime(t.updatedAt, timeFormat)}
              </span>
            </button>
          );
        })}
      </nav>

      <div className="sidebar-shelf">
        <span>All threads</span>
        <span className="sidebar-count">{props.threads.length}</span>
      </div>

      <div className="sidebar-foot">
        <a className="sidebar-action sidebar-action--link" href="#/settings">
          <Settings size={16} aria-hidden />
          Settings
        </a>
        <a className="ui-icon-btn" href="#/design" aria-label="Design system" title="Design system">
          <Palette size={16} />
        </a>
        <span className="spacer" />
        {updates.info?.state.status === "ready" && (
          <Button
            size="sm"
            variant="primary"
            icon={<Download size={14} />}
            title={`Mugen ${updates.info.state.version} is downloaded`}
            onClick={() => void updates.bridge?.install()}
          >
            Restart to update
          </Button>
        )}
        <span
          className={`conn__dot ${props.connected ? "on" : ""}`}
          role="status"
          aria-label={props.connected ? "Connected to the Mugen server" : "Reconnecting to the Mugen server"}
          title={props.connected ? "Connected to the Mugen server" : "Reconnecting…"}
        />
      </div>
    </aside>
  );
}
