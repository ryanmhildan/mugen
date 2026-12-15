import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Archive, ClipboardCheck, Folder, FolderOpen, FolderTree, GitBranch, GitCompare, Globe, Info, PanelLeft, Route, SquareTerminal, TextCursorInput, Trash2, X } from "lucide-react";
import {
  DEFAULT_FLOW,
  PERMISSION_MODES,
  allModels,
  findModel,
  type AgentCommand,
  type Effort,
  type FileDiff,
  type FlowSetup,
  type GitStatus,
  type ImageUpload,
  type PermissionMode,
  type StoredEvent,
  type Thread,
} from "@mugen/contracts";
import { useMugen, type Listen } from "./useMugen.ts";
import { Sidebar } from "./app/Sidebar.tsx";
import { Composer } from "./app/Composer.tsx";
import { useDraftImages } from "./app/draftImages.ts";
import { toUploads } from "./app/images.ts";
import type { MentionSource } from "./app/mention.ts";
import { accessCommands, agentSlashCommands, type SlashCommand } from "./app/slash.ts";
import { Transcript } from "./app/Transcript.tsx";
import { folderName, initials, recentFolders, relativePaths, samePath, threadProject } from "./app/format.ts";
import { PermissionCard } from "./app/PermissionCard.tsx";
import { SidePanel } from "./app/SidePanel.tsx";
import { activeTab, addTab, clearFind, loadPanel, openDiff, openFile, openSearch, openUrl, savePanel, showKind, type PanelKind, type PanelState } from "./app/panelTabs.ts";
import { ProvidersContext, useProviders } from "./app/providers.ts";
import { SettingsScreen, sectionFromHash, type SettingsSection } from "./app/Settings.tsx";
import { getPrefs, useApplyPrefs, usePrefs } from "./app/prefs.ts";
import { useNotifications } from "./app/notify.ts";
import { ImportScreen } from "./app/ImportScreen.tsx";
import { Badge, Button, IconButton, Input, Logo, MenuItem, MenuLabel, MenuSeparator, Popover } from "./design/components.tsx";
import { FlowPicker } from "./app/Pickers.tsx";
import { DesignPage } from "./design/DesignPage.tsx";

const LAST_CWD = "mugen.lastCwd";
const SIDEBAR = "mugen.sidebar";
const FLOW = "mugen.flow";
const FLOW_ON = "mugen.flowOn";
const WORKTREE_ON = "mugen.worktreeOn";

function loadFlow(): FlowSetup {
  try {
    const saved = JSON.parse(localStorage.getItem(FLOW) ?? "null") as FlowSetup | null;
    if (saved && findModel(saved.research.model) && findModel(saved.execute.model)) return saved;
  } catch {
    // Fall back to the default below.
  }
  return DEFAULT_FLOW;
}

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
  useApplyPrefs();
  if (hash === "#/design") return <DesignPage />;
  return <Workspace settings={hash.startsWith("#/settings") ? sectionFromHash(hash) : null} />;
}

type Send = ReturnType<typeof useMugen>["send"];

function Workspace({ settings }: { settings: SettingsSection | null }) {
  const { state, send, listen, chooseFolder, openThread, clearError, clearNotice, clearCreated } = useMugen();
  // The side panel stays open from one thread to the next; its tabs belong to each thread.
  const [panelOpen, setPanelOpen] = useState(false);
  // Asked again after a reconnect, since a message sent while offline is dropped.
  const askFolder = useCallback(
    (cwd: string) => {
      if (state.connected) send({ t: "folder.info", cwd });
    },
    [send, state.connected],
  );
  const [activeId, setActiveId] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(() => localStorage.getItem(SIDEBAR) !== "closed");
  // The first message of a thread being created, sent once the server has made it.
  const [pending, setPending] = useState<{ text: string; images: ImageUpload[] } | null>(null);
  const [importing, setImporting] = useState(false);

  const active = state.threads.find((t) => t.id === activeId) ?? null;
  const visible = state.threads.filter((t) => !t.archivedAt);

  useNotifications(state.threads, (id) => {
    location.hash = "";
    select(id);
  });

  const select = (id: string) => {
    setImporting(false);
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
    if (pending) {
      send({ t: "turn.send", threadId: created.id, text: pending.text, ...(pending.images.length ? { images: pending.images } : {}) });
    }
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
            section={settings}
            providers={state.providers}
            threads={state.threads}
            serverInfo={state.serverInfo}
            worktrees={state.worktrees}
            send={send}
            onBack={() => (location.hash = "")}
            onOpenThread={(id) => {
              location.hash = "";
              select(id);
            }}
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
          threads={visible}
          activeId={activeId}
          connected={state.connected}
          onSelect={select}
          onNew={() => {
            setImporting(false);
            setActiveId(null);
          }}
          onImport={() => {
            setActiveId(null);
            setImporting(true);
          }}
          onCollapse={toggleSidebar}
        />
      )}
      <main className="main">
        {toasts}
        {importing ? (
          <ImportScreen
            sessions={state.importable}
            send={send}
            onOpen={select}
            topBar={<TopBar leading={leading} title="Import from Claude Code" />}
          />
        ) : active ? (
          <ThreadScreen
            key={active.id}
            thread={active}
            events={state.events[active.id]}
            live={state.live[active.id] ?? ""}
            send={send}
            listen={listen}
            panelOpen={panelOpen}
            onPanelOpen={setPanelOpen}
            connected={state.connected}
            leading={leading}
            git={state.git[active.id]}
            gitFiles={state.gitFiles}
            fileSearch={state.fileSearch}
            agentCommands={state.agentCommands}
            onNew={() => setActiveId(null)}
            onArchive={() => {
              send({ t: "thread.archive", threadId: active.id, archived: true });
              setActiveId(null);
            }}
          />
        ) : (
          <NewThreadScreen
            busy={pending !== null || !state.connected}
            leading={leading}
            folders={state.folders}
            recentFolders={recentFolders(state.threads, localStorage.getItem(LAST_CWD))}
            chooseFolder={chooseFolder}
            onAskFolder={askFolder}
            fileSearch={state.fileSearch}
            onSearchFiles={(cwd, query) => send({ t: "files.search", cwd, query })}
            agentCommands={state.agentCommands}
            onListCommands={(cwd) => send({ t: "commands.list", cwd })}
            onStart={(input) => {
              localStorage.setItem(LAST_CWD, input.cwd);
              setPending({ text: input.text, images: input.images });
              send({
                t: "thread.create",
                cwd: input.cwd,
                model: input.model,
                effort: input.effort,
                permissionMode: input.mode,
                ...(input.flow ? { flow: input.flow } : {}),
                ...(input.worktree ? { worktree: true } : {}),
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

type AgentCommandsResult = { cwd: string; commands: AgentCommand[] } | null;

/** Claude Code's commands for the / menu, asked for whenever the folder changes. */
function useAgentCommands(cwd: string, claude: boolean, list: (cwd: string) => void, result: AgentCommandsResult): SlashCommand[] {
  useEffect(() => {
    if (claude && cwd) list(cwd);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cwd, claude]);
  return claude && result && result.cwd === cwd ? agentSlashCommands(result.commands) : [];
}

function NewThreadScreen(props: {
  busy: boolean;
  leading: ReactNode;
  folders: Record<string, { repo: boolean; branch: string | null }>;
  onAskFolder: (cwd: string) => void;
  recentFolders: string[];
  chooseFolder: ChooseFolder;
  fileSearch: MentionSource["result"];
  onSearchFiles: (cwd: string, query: string) => void;
  agentCommands: AgentCommandsResult;
  onListCommands: (cwd: string) => void;
  onStart: (input: {
    cwd: string;
    model: string;
    effort: Effort;
    mode: PermissionMode;
    text: string;
    images: ImageUpload[];
    flow?: FlowSetup;
    worktree?: boolean;
  }) => void;
}) {
  const [cwd, setCwd] = useState(() => localStorage.getItem(LAST_CWD) ?? "");
  const [flowOn, setFlowOn] = useState(() => localStorage.getItem(FLOW_ON) === "on");
  const [flow, setFlow] = useState<FlowSetup>(loadFlow);
  const toggleFlow = (on: boolean) => {
    localStorage.setItem(FLOW_ON, on ? "on" : "off");
    setFlowOn(on);
  };
  const changeFlow = (next: FlowSetup) => {
    localStorage.setItem(FLOW, JSON.stringify(next));
    setFlow(next);
  };
  const [folderOpen, setFolderOpen] = useState(false);
  const [ownTree, setOwnTree] = useState(() => localStorage.getItem(WORKTREE_ON) === "on");
  const toggleOwnTree = () => {
    localStorage.setItem(WORKTREE_ON, ownTree ? "off" : "on");
    setOwnTree(!ownTree);
  };
  // Only a folder inside a git repository can have its own worktree.
  const folder = cwd.trim() ? props.folders[cwd.trim()] : undefined;
  const { onAskFolder } = props;
  useEffect(() => {
    if (cwd.trim()) onAskFolder(cwd.trim());
  }, [cwd, onAskFolder]);
  const worktree = ownTree && folder?.repo === true;
  // New threads start from Settings → Chat; the composer can still change them.
  const [model, setModel] = useState(() => getPrefs().defaultModel);
  const [effort, setEffort] = useState<Effort>(() => getPrefs().defaultEffort);
  const [mode, setMode] = useState<PermissionMode>(() => getPrefs().defaultAccess);
  const [draft, setDraft] = useState("");
  const attach = useDraftImages();
  const project = cwd ? folderName(cwd) : null;
  const providers = useProviders();

  // If the chosen model's provider was turned off, move to a model that can run.
  useEffect(() => {
    const provider = findModel(model)?.provider;
    if (provider && !providers.enabled(provider)) {
      const next = allModels().find((m) => providers.enabled(m.provider));
      if (next) setModel(next.id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [providers.list, model]);

  // Research wraps the message, so Claude Code would not see a leading /name.
  const claudeCommands = useAgentCommands(
    cwd.trim(),
    findModel(model)?.provider === "claude" && !flowOn,
    props.onListCommands,
    props.agentCommands,
  );
  const newCommands = [...accessCommands(setMode), ...claudeCommands];

  return (
    <section className="screen">
      <TopBar leading={props.leading} project={project ?? undefined} title="New thread" />
      <div className="hero">
        <div className="hero__center">
          <span className="hero__mark">
            <Logo size={84} />
          </span>
          <h1 className="hero__title">
            {project ? `Welcome back. What should we build in ${project}?` : "Welcome to Mugen. Choose a project folder to start."}
          </h1>
        </div>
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
          placeholder={flowOn ? "Describe the task. It is researched first, then built after you approve the plan." : undefined}
          modelSlot={flowOn ? <FlowPicker setup={flow} onChange={changeFlow} onOff={() => toggleFlow(false)} /> : undefined}
          onSubmit={() => {
            props.onStart({
              cwd: cwd.trim(),
              model,
              effort,
              mode,
              text: draft.trim(),
              images: toUploads(attach.images),
              ...(flowOn ? { flow: { ...flow, execute: { ...flow.execute, permissionMode: mode } } } : {}),
              ...(worktree ? { worktree: true } : {}),
            });
            setDraft("");
            attach.clear();
          }}
          attach={attach}
          commands={newCommands}
          mentions={
            cwd.trim()
              ? { cwd: cwd.trim(), search: (q) => props.onSearchFiles(cwd.trim(), q), result: props.fileSearch }
              : undefined
          }
          context={
            <>
              <FolderPicker
                cwd={cwd}
                onChange={setCwd}
                open={folderOpen}
                onOpenChange={setFolderOpen}
                recent={props.recentFolders}
                choose={props.chooseFolder}
              />
              {!flowOn && (
                <button
                  type="button"
                  className="chip"
                  onClick={() => toggleFlow(true)}
                  title="Research with one model, review the plan, then build it with another"
                >
                  <Route size={14} />
                  Research → Execute
                </button>
              )}
              {folder?.repo && (
                <button
                  type="button"
                  className="chip"
                  aria-pressed={ownTree}
                  onClick={toggleOwnTree}
                  title={
                    ownTree
                      ? "This thread gets its own git worktree and branch, so other threads in this repository are not affected"
                      : `Work directly in the folder${folder.branch ? ` (branch ${folder.branch})` : ""}. Click to give the thread its own worktree and branch`
                  }
                >
                  <GitBranch size={14} />
                  {ownTree ? "Own worktree" : "Local"}
                </button>
              )}
            </>
          }
        />
      </div>
    </section>
  );
}

type ChooseFolder = ReturnType<typeof useMugen>["chooseFolder"];

/**
 * The project folder: recent folders, the system's folder dialog, or a typed
 * path for when no dialog is at hand.
 */
function FolderPicker(props: {
  cwd: string;
  onChange: (cwd: string) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  recent: string[];
  choose: ChooseFolder;
}) {
  const [typing, setTyping] = useState(false);
  const [value, setValue] = useState(props.cwd);
  const [note, setNote] = useState<string | null>(null);
  const [choosing, setChoosing] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (props.open) {
      setValue(props.cwd);
    } else {
      setNote(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.open]);
  useEffect(() => {
    if (props.open && typing) requestAnimationFrame(() => input.current?.select());
  }, [props.open, typing]);

  const use = (path: string) => {
    props.onChange(path);
    props.onOpenChange(false);
  };
  const browse = async () => {
    props.onOpenChange(false);
    setChoosing(true);
    const answer = await props.choose(props.cwd || undefined);
    setChoosing(false);
    if (answer.path) return props.onChange(answer.path);
    if (answer.error) {
      // No dialog here (a Linux without zenity, say): type the path instead.
      setNote(answer.error);
      setTyping(true);
      props.onOpenChange(true);
    }
  };

  return (
    <Popover
      open={props.open}
      onClose={() => props.onOpenChange(false)}
      side="top"
      width={440}
      trigger={
        <button
          type="button"
          className="chip"
          aria-expanded={props.open}
          aria-haspopup="menu"
          disabled={choosing}
          onClick={() => {
            setTyping(false);
            props.onOpenChange(!props.open);
          }}
          title={props.cwd || undefined}
        >
          <Folder size={14} />
          {choosing ? "Choosing…" : props.cwd ? folderName(props.cwd) : "Choose folder"}
        </button>
      }
    >
      {typing ? (
        <form
          className="folder-form"
          onSubmit={(e) => {
            e.preventDefault();
            use(value.trim());
          }}
        >
          {note && <p className="folder-form__note" role="alert">{note}</p>}
          <div className="folder-form__row">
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
          </div>
        </form>
      ) : (
        <div role="menu" aria-label="Project folder">
          {props.recent.length > 0 && (
            <>
              <MenuLabel>Recent</MenuLabel>
              {props.recent.map((path) => (
                <MenuItem
                  key={path}
                  icon={<Folder size={14} />}
                  label={
                    <span className="folder-menu__item">
                      {folderName(path)}
                      <span className="folder-menu__path">{path}</span>
                    </span>
                  }
                  selected={samePath(path, props.cwd)}
                  onSelect={() => use(path)}
                />
              ))}
              <MenuSeparator />
            </>
          )}
          <MenuItem icon={<FolderOpen size={14} />} label="Choose a different folder…" onSelect={() => void browse()} />
          <MenuItem icon={<TextCursorInput size={14} />} label="Type a path…" onSelect={() => setTyping(true)} />
        </div>
      )}
    </Popover>
  );
}

function ThreadScreen(props: {
  thread: Thread;
  events: StoredEvent[] | undefined;
  live: string;
  send: Send;
  listen: Listen;
  panelOpen: boolean;
  onPanelOpen: (open: boolean) => void;
  connected: boolean;
  leading: ReactNode;
  git: GitStatus | undefined;
  gitFiles: Record<string, { diff: FileDiff | null; note?: string }>;
  fileSearch: MentionSource["result"];
  agentCommands: AgentCommandsResult;
  onNew: () => void;
  onArchive: () => void;
}) {
  const { thread, send } = props;
  const prefs = usePrefs();
  const [draft, setDraft] = useState("");
  const attach = useDraftImages();
  const changed = props.git?.repo ? props.git.files.length : null;

  // Keep the change count current: on open and whenever a turn ends.
  useEffect(() => {
    if (!thread.running) send({ t: "git.status", threadId: thread.id });
  }, [thread.id, thread.running, send]);
  const flow = thread.flow;
  const reviewing = flow?.stage === "review" && !thread.running;
  const last = props.events?.at(-1)?.event;
  // Research ended but wrote no plan (the agent can stop after a refused step).
  const noPlan = flow?.stage === "research" && !thread.running && last?.kind === "turn_end";

  // Research wraps the message, so Claude Code would not see a leading /name.
  const researching = flow?.stage === "research" || flow?.stage === "review";
  const claude = thread.provider === "claude" && findModel(thread.model)?.provider === "claude" && !researching;
  const claudeCommands = useAgentCommands(thread.cwd, claude, (cwd) => send({ t: "commands.list", cwd }), props.agentCommands);
  const { panelOpen, onPanelOpen } = props;
  // The thread's panel tabs, saved per thread (ThreadScreen is keyed by thread).
  const [tabs, setTabsState] = useState<PanelState>(() => loadPanel(thread.id));
  const setTabs = useCallback(
    (update: (state: PanelState) => PanelState) =>
      setTabsState((state) => {
        const next = update(state);
        savePanel(thread.id, next);
        return next;
      }),
    [thread.id],
  );
  const closePanel = () => {
    setTabs(clearFind);
    onPanelOpen(false);
  };
  /** The kind of tab showing, when the panel is open. */
  const showing = panelOpen ? activeTab(tabs)?.kind : undefined;
  /** Shows a kind of tab (adding one if the thread has none), or closes the panel when it is showing. */
  const togglePanel = (kind: PanelKind) => {
    if (showing === kind) return closePanel();
    if (kind === "review") send({ t: "git.status", threadId: thread.id });
    setTabs((s) => showKind(s, kind));
    onPanelOpen(true);
  };
  const newTab = (kind: PanelKind) => {
    setTabs((s) => addTab(s, kind));
    onPanelOpen(true);
  };
  const searchFiles = () => {
    setTabs(openSearch);
    onPanelOpen(true);
  };
  // Links in the transcript: a file opens in Files, a local page in a Browser tab.
  const openFileInPanel = (ref: { path: string; line?: number }) => {
    setTabs((s) => openFile(s, ref.path, ref.line));
    onPanelOpen(true);
  };
  const openUrlInPanel = (url: string) => {
    setTabs((s) => openUrl(s, url));
    onPanelOpen(true);
  };
  // A diff tab names its file as git lists it: from the repository's root.
  const openDiffInPanel = (ref: { path: string }) => {
    const git = props.git;
    const path = git?.repo ? `${git.prefix ?? ""}${ref.path}` : ref.path;
    setTabs((s) => openDiff(s, path));
    onPanelOpen(true);
  };
  const panelCommand = (name: string, kind: PanelKind, what: string): SlashCommand => ({
    name,
    description: showing === kind ? `Close the ${what}` : `Open the ${what}`,
    tag: "Mugen",
    run: () => togglePanel(kind),
  });
  // Ctrl+` shows and hides the terminal, Ctrl+Shift+` opens another, Ctrl+Shift+F searches inside files.
  const keys = useRef({ togglePanel, newTab, searchFiles });
  keys.current = { togglePanel, newTab, searchFiles };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      if (e.code === "Backquote") {
        e.preventDefault();
        if (e.repeat) return;
        if (e.shiftKey) keys.current.newTab("terminal");
        else keys.current.togglePanel("terminal");
      } else if (e.shiftKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        if (e.repeat) return;
        keys.current.searchFiles();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const commands: SlashCommand[] = [
    { name: "new", description: "Start a new thread", tag: "Mugen", run: props.onNew },
    panelCommand("changes", "review", "Changes panel"),
    panelCommand("files", "files", "Files panel"),
    panelCommand("terminal", "terminal", "terminal"),
    { name: "new-terminal", description: "Open another terminal", tag: "Mugen", run: () => newTab("terminal") },
    panelCommand("browser", "browser", "browser"),
    { name: "new-browser", description: "Open another browser tab", tag: "Mugen", run: () => newTab("browser") },
    ...accessCommands((permissionMode) => send({ t: "thread.update", threadId: thread.id, permissionMode })),
    // Claude Code's own; only a session that exists has anything to compact.
    ...(claude && thread.providerSessionId
      ? [{ name: "compact", description: "Summarize the conversation so far to free up context", tag: "Claude Code" }]
      : []),
    ...claudeCommands,
  ];

  return (
    <div className="split">
    <section className="screen">
      <TopBar
        leading={props.leading}
        project={threadProject(thread)}
        title={thread.title}
        actions={
          <>
          {flow && flow.stage !== "done" && <FlowBadge stage={flow.stage} />}
          <Button
            size="sm"
            variant="ghost"
            aria-pressed={showing === "review"}
            icon={<GitCompare size={14} />}
            onClick={() => togglePanel("review")}
          >
            Changes{changed ? ` · ${changed}` : ""}
          </Button>
          <IconButton label="Files" aria-pressed={showing === "files"} onClick={() => togglePanel("files")}>
            <FolderTree size={16} />
          </IconButton>
          <IconButton label="Terminal (Ctrl+`)" aria-pressed={showing === "terminal"} onClick={() => togglePanel("terminal")}>
            <SquareTerminal size={16} />
          </IconButton>
          <IconButton label="Browser" aria-pressed={showing === "browser"} onClick={() => togglePanel("browser")}>
            <Globe size={16} />
          </IconButton>
          <IconButton
            label={thread.running ? "Stop the thread to archive it" : "Archive thread"}
            disabled={thread.running}
            onClick={props.onArchive}
          >
            <Archive size={16} />
          </IconButton>
          <IconButton
            label="Delete thread"
            onClick={() => {
              if (!prefs.confirmDelete || confirm(`Delete "${thread.title}"? Its history in Mugen is removed.`)) {
                send({ t: "thread.delete", threadId: thread.id });
                savePanel(thread.id, { tabs: [], active: null });
              }
            }}
          >
            <Trash2 size={16} />
          </IconButton>
          </>
        }
      />
      <Transcript
        threadId={thread.id}
        events={props.events}
        live={props.live}
        running={thread.running}
        cwd={thread.cwd}
        send={send}
        listen={props.listen}
        onOpenFile={openFileInPanel}
        onOpenUrl={openUrlInPanel}
        onOpenDiff={openDiffInPanel}
      />
      <Composer
        draft={draft}
        onDraft={setDraft}
        running={thread.running}
        canSubmit={props.connected}
        onStop={() => send({ t: "turn.interrupt", threadId: thread.id })}
        onSubmit={() => {
          const images = toUploads(attach.images);
          send({ t: "turn.send", threadId: thread.id, text: draft.trim(), ...(images.length ? { images } : {}) });
          setDraft("");
          attach.clear();
        }}
        attach={attach}
        commands={commands}
        mentions={{
          cwd: thread.cwd,
          search: (query) => send({ t: "files.search", cwd: thread.cwd, query }),
          result: props.fileSearch,
        }}
        model={thread.model}
        onModel={(model) => send({ t: "thread.update", threadId: thread.id, model })}
        effort={thread.effort}
        onEffort={(effort) => send({ t: "thread.update", threadId: thread.id, effort })}
        threadProvider={thread.provider}
        above={
          thread.waiting.length > 0 ? (
            <PermissionCard thread={thread} send={send} relative={(t) => relativePaths(t, thread.cwd)} />
          ) : reviewing && flow ? (
            <ReviewCard thread={thread} send={send} />
          ) : noPlan ? (
            <NoPlanCard thread={thread} send={send} />
          ) : undefined
        }
        mode={thread.permissionMode}
        onMode={(permissionMode) => send({ t: "thread.update", threadId: thread.id, permissionMode })}
        placeholder={
          thread.running
            ? "Working… type your next message"
            : reviewing
              ? "Ask for changes to the plan…"
              : "Ask anything"
        }
        context={
          <>
            <span className="chip chip--static" title={thread.cwd}>
              <Folder size={14} />
              {threadProject(thread)}
            </span>
            {thread.worktree && (
              <span
                className="chip chip--static"
                title={`Own worktree at ${thread.worktree.path}${thread.worktree.baseBranch ? `, branched from ${thread.worktree.baseBranch}` : ""}`}
              >
                <GitBranch size={14} />
                {thread.worktree.branch}
              </span>
            )}
          </>
        }
      />
    </section>
    {panelOpen && (
      <SidePanel
        thread={thread}
        state={tabs}
        onState={setTabs}
        onClose={closePanel}
        events={props.events}
        git={props.git}
        gitFiles={props.gitFiles}
        send={send}
        listen={props.listen}
      />
    )}
    </div>
  );
}

const STAGE_LABELS = { research: "Researching", review: "Review the plan", execute: "Executing" } as const;

function FlowBadge({ stage }: { stage: keyof typeof STAGE_LABELS }) {
  return (
    <Badge tone={stage === "review" ? "accent" : "neutral"} dot>
      {STAGE_LABELS[stage]}
    </Badge>
  );
}

/** Shown when the research is done: approve the plan and hand it to the execute model. */
function ReviewCard(props: { thread: Thread; send: Send }) {
  const { thread, send } = props;
  const flow = thread.flow!;
  const [note, setNote] = useState("");
  const providers = useProviders();
  const model = findModel(flow.execute.model);
  const access = PERMISSION_MODES.find((m) => m.id === flow.execute.permissionMode)?.label;
  const off = model ? !providers.enabled(model.provider) : true;

  const execute = () => send({ t: "flow.execute", threadId: thread.id, ...(note.trim() ? { note: note.trim() } : {}) });

  return (
    <div className="review-card" role="region" aria-label="Plan review">
      <div className="review-card__head">
        <ClipboardCheck size={18} />
        <div>
          <h2>Plan ready for review</h2>
          <p>
            Read the research above. Ask for changes below, or approve it and {model?.label ?? flow.execute.model} builds
            it with {access?.toLowerCase()} access and the whole conversation as context.
          </p>
        </div>
      </div>
      <div className="review-card__actions">
        <Input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !off) execute();
          }}
          placeholder="Notes for the build (optional)"
          aria-label="Notes for the build"
        />
        <Button variant="ghost" size="sm" onClick={() => send({ t: "flow.leave", threadId: thread.id })}>
          Leave flow
        </Button>
        <Button variant="primary" size="sm" disabled={off} onClick={execute}>
          Execute with {model?.label.replace(/^Claude /, "") ?? flow.execute.model}
        </Button>
      </div>
    </div>
  );
}

function NoPlanCard(props: { thread: Thread; send: Send }) {
  const { thread, send } = props;
  return (
    <div className="review-card" role="region" aria-label="Research">
      <div className="review-card__head">
        <ClipboardCheck size={18} />
        <div>
          <h2>No plan yet</h2>
          <p>The research ended without a written plan. Ask for it, or leave the flow and keep chatting.</p>
        </div>
      </div>
      <div className="review-card__actions">
        <span className="spacer" />
        <Button variant="ghost" size="sm" onClick={() => send({ t: "flow.leave", threadId: thread.id })}>
          Leave flow
        </Button>
        <Button
          variant="primary"
          size="sm"
          onClick={() =>
            send({ t: "turn.send", threadId: thread.id, text: "Write the implementation plan now, in your reply." })
          }
        >
          Ask for the plan
        </Button>
      </div>
    </div>
  );
}
