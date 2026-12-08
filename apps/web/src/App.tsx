import { useEffect, useRef, useState, type ReactNode } from "react";
import { Folder, Info, PanelLeft, Trash2, X } from "lucide-react";
import {
  DEFAULT_EFFORT,
  DEFAULT_MODEL,
  MODELS,
  findModel,
  type Effort,
  type PermissionMode,
  type StoredEvent,
  type Thread,
} from "@mugen/contracts";
import { useMugen } from "./useMugen.ts";
import { Sidebar } from "./app/Sidebar.tsx";
import { Composer } from "./app/Composer.tsx";
import { Transcript } from "./app/Transcript.tsx";
import { folderName, initials } from "./app/format.ts";
import { ProvidersContext, useProviders } from "./app/providers.ts";
import { SettingsScreen } from "./app/Settings.tsx";
import { Button, IconButton, Input, Popover } from "./design/components.tsx";
import { DesignPage } from "./design/DesignPage.tsx";

const LAST_CWD = "mugen.lastCwd";
const SIDEBAR = "mugen.sidebar";

function useHash() {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const on = () => setHash(location.hash);
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
  return hash;
}

export function App() {
  const hash = useHash();
  if (hash === "#/design") return <DesignPage />;
  return <Workspace settings={hash === "#/settings"} />;
}

type Send = ReturnType<typeof useMugen>["send"];

function Workspace({ settings }: { settings: boolean }) {
  const { state, send, openThread, clearError, clearNotice, clearCreated } = useMugen();
  const [activeId, setActiveId] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(() => localStorage.getItem(SIDEBAR) !== "closed");
  // The first message of a new thread waits here until the server creates it.
  const [pending, setPending] = useState<string | null>(null);

  const active = state.threads.find((t) => t.id === activeId) ?? null;

  const select = (id: string) => {
    setActiveId(id);
    openThread(id);
  };

  const toggleSidebar = () => {
    setSidebarOpen((open) => {
      localStorage.setItem(SIDEBAR, open ? "closed" : "open");
      return !open;
    });
  };

  useEffect(() => {
    const created = state.created;
    if (!created) return;
    select(created.id);
    if (pending) send({ t: "turn.send", threadId: created.id, text: pending });
    setPending(null);
    clearCreated();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.created]);

  useEffect(() => {
    // A message sent while the server is away is lost; let the user send again.
    if (state.error || !state.connected) setPending(null);
  }, [state.error, state.connected]);

  useEffect(() => {
    if (activeId && !state.threads.some((t) => t.id === activeId)) setActiveId(null);
  }, [state.threads, activeId]);

  useEffect(() => {
    if (!state.notice) return;
    const id = setTimeout(clearNotice, 12_000);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.notice]);

  const toasts = (
    <>
      {state.error && (
        <div className="toast" role="alert">
          <span>{state.error}</span>
          <IconButton label="Dismiss" size="sm" onClick={clearError}>
            <X size={14} />
          </IconButton>
        </div>
      )}
      {state.notice && !state.error && (
        <div className="toast toast--info" role="status">
          <Info size={15} />
          <span>{state.notice}</span>
          <IconButton label="Dismiss" size="sm" onClick={clearNotice}>
            <X size={14} />
          </IconButton>
        </div>
      )}
    </>
  );

  if (settings) {
    return (
      <ProvidersContext.Provider value={state.providers}>
        <div className="settings-wrap">
          {toasts}
          <SettingsScreen
            providers={state.providers}
            send={send}
            onBack={() => (location.hash = "")}
          />
        </div>
      </ProvidersContext.Provider>
    );
  }

  const leading = sidebarOpen ? null : (
    <IconButton label="Show sidebar" onClick={toggleSidebar}>
      <PanelLeft size={16} />
    </IconButton>
  );

  return (
    <ProvidersContext.Provider value={state.providers}>
    <div className={`shell ${sidebarOpen ? "" : "shell--collapsed"}`}>
      {sidebarOpen && (
        <Sidebar
          threads={state.threads}
          activeId={activeId}
          connected={state.connected}
          onSelect={select}
          onNew={() => setActiveId(null)}
          onCollapse={toggleSidebar}
        />
      )}
      <main className="main">
        {toasts}
        {active ? (
          <ThreadScreen
            key={active.id}
            thread={active}
            events={state.events[active.id]}
            live={state.live[active.id] ?? ""}
            send={send}
            connected={state.connected}
            leading={leading}
          />
        ) : (
          <NewThreadScreen
            busy={pending !== null || !state.connected}
            leading={leading}
            onStart={(input) => {
              localStorage.setItem(LAST_CWD, input.cwd);
              setPending(input.text);
              send({
                t: "thread.create",
                cwd: input.cwd,
                model: input.model,
                effort: input.effort,
                permissionMode: input.mode,
              });
            }}
          />
        )}
      </main>
    </div>
    </ProvidersContext.Provider>
  );
}

function TopBar(props: { leading?: ReactNode; project?: string; title: string; actions?: ReactNode }) {
  return (
    <header className="topbar">
      {props.leading}
      <nav className="crumbs" aria-label="Location">
        {props.project && (
          <>
            <span className="crumbs__project">
              <span className="crumbs__tag" aria-hidden>{initials(props.project)}</span>
              {props.project}
            </span>
            <span className="crumbs__sep">/</span>
          </>
        )}
        <span className="crumbs__title">{props.title}</span>
      </nav>
      <div className="topbar__actions">{props.actions}</div>
    </header>
  );
}

function NewThreadScreen(props: {
  busy: boolean;
  leading: ReactNode;
  onStart: (input: {
    cwd: string;
    model: string;
    effort: Effort;
    mode: PermissionMode;
    text: string;
  }) => void;
}) {
  const [cwd, setCwd] = useState(() => localStorage.getItem(LAST_CWD) ?? "");
  const [folderOpen, setFolderOpen] = useState(false);
  const [model, setModel] = useState(DEFAULT_MODEL);
  const [effort, setEffort] = useState<Effort>(DEFAULT_EFFORT);
  const [mode, setMode] = useState<PermissionMode>("acceptEdits");
  const [draft, setDraft] = useState("");
  const project = cwd ? folderName(cwd) : null;
  const providers = useProviders();

  // If the chosen model's provider was turned off, move to a model that can run.
  useEffect(() => {
    const provider = findModel(model)?.provider;
    if (provider && !providers.enabled(provider)) {
      const next = MODELS.find((m) => providers.enabled(m.provider));
      if (next) setModel(next.id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [providers.list, model]);

  return (
    <section className="screen">
      <TopBar leading={props.leading} project={project ?? undefined} title="New thread" />
      <div className="hero">
        <h1 className="hero__title">
          {project ? `What should we build in ${project}?` : "What should we build?"}
        </h1>
        <button type="button" className="hero__sub" onClick={() => setFolderOpen(true)}>
          {project ? "or pick another folder" : "Pick a project folder to start"}
        </button>
        <Composer
          draft={draft}
          onDraft={setDraft}
          model={model}
          onModel={setModel}
          effort={effort}
          onEffort={setEffort}
          mode={mode}
          onMode={setMode}
          autoFocus
          canSubmit={cwd.trim().length > 0 && !props.busy}
          onSubmit={() => {
            props.onStart({ cwd: cwd.trim(), model, effort, mode, text: draft.trim() });
            setDraft("");
          }}
          footerStart={
            <FolderPicker
              cwd={cwd}
              onChange={setCwd}
              open={folderOpen}
              onOpenChange={setFolderOpen}
            />
          }
        />
      </div>
    </section>
  );
}

function FolderPicker(props: {
  cwd: string;
  onChange: (cwd: string) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [value, setValue] = useState(props.cwd);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (props.open) {
      setValue(props.cwd);
      requestAnimationFrame(() => input.current?.select());
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.open]);

  return (
    <Popover
      open={props.open}
      onClose={() => props.onOpenChange(false)}
      side="bottom"
      width={440}
      trigger={
        <button
          type="button"
          className="chip"
          aria-expanded={props.open}
          onClick={() => props.onOpenChange(!props.open)}
          title={props.cwd || undefined}
        >
          <Folder size={14} />
          {props.cwd ? folderName(props.cwd) : "Choose folder"}
        </button>
      }
    >
      <form
        className="folder-form"
        onSubmit={(e) => {
          e.preventDefault();
          props.onChange(value.trim());
          props.onOpenChange(false);
        }}
      >
        <Input
          ref={input}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="D:\IT-Project\my-app"
          aria-label="Project folder"
        />
        <Button type="submit" variant="primary" size="sm" disabled={!value.trim()}>
          Use folder
        </Button>
      </form>
    </Popover>
  );
}

function ThreadScreen(props: {
  thread: Thread;
  events: StoredEvent[] | undefined;
  live: string;
  send: Send;
  connected: boolean;
  leading: ReactNode;
}) {
  const { thread, send } = props;
  const [draft, setDraft] = useState("");

  return (
    <section className="screen">
      <TopBar
        leading={props.leading}
        project={folderName(thread.cwd)}
        title={thread.title}
        actions={
          <IconButton
            label="Delete thread"
            onClick={() => {
              if (confirm(`Delete "${thread.title}"? Its history in Mugen is removed.`)) {
                send({ t: "thread.delete", threadId: thread.id });
              }
            }}
          >
            <Trash2 size={16} />
          </IconButton>
        }
      />
      <Transcript events={props.events} live={props.live} running={thread.running} cwd={thread.cwd} />
      <Composer
        draft={draft}
        onDraft={setDraft}
        running={thread.running}
        canSubmit={props.connected}
        onStop={() => send({ t: "turn.interrupt", threadId: thread.id })}
        onSubmit={() => {
          send({ t: "turn.send", threadId: thread.id, text: draft.trim() });
          setDraft("");
        }}
        model={thread.model}
        onModel={(model) => send({ t: "thread.update", threadId: thread.id, model })}
        effort={thread.effort}
        onEffort={(effort) => send({ t: "thread.update", threadId: thread.id, effort })}
        lockedProvider={thread.provider}
        mode={thread.permissionMode}
        onMode={(permissionMode) => send({ t: "thread.update", threadId: thread.id, permissionMode })}
        placeholder={thread.running ? "Working… type your next message" : "Ask anything"}
        footerStart={
          <span className="chip chip--static" title={thread.cwd}>
            <Folder size={14} />
            {folderName(thread.cwd)}
          </span>
        }
      />
    </section>
  );
}
