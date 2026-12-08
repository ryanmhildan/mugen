import { useEffect, useState, type ReactNode } from "react";
import { ArchiveRestore, Bell, Copy, Download, ExternalLink, FolderX, Monitor, Moon, RefreshCw, Snowflake, Sun, Trash2 } from "lucide-react";
import type { ClientMessage, MugenWorktree, ServerInfo, Thread } from "@mugen/contracts";
import { Button, DiffView, Logo, Segmented, Spinner, Switch } from "../design/components.tsx";
import { AccessPicker, ModelPicker } from "./Pickers.tsx";
import { folderName, relativeTime, threadProject, threadTime } from "./format.ts";
import { resetPrefs, setPrefs, usePrefs, type Accent } from "./prefs.ts";
import { updateText, useUpdates } from "./updates.ts";

type Send = (msg: ClientMessage) => void;

/** A page of Settings: a title, a line about it, then its groups. */
export function SettingsPanel(props: { title: string; description: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="settings-panel">
      <header className="settings-panel__head">
        <div>
          <h1>{props.title}</h1>
          <p>{props.description}</p>
        </div>
        <span className="spacer" />
        {props.actions}
      </header>
      {props.children}
    </section>
  );
}

function Group(props: { title?: string; children: ReactNode }) {
  return (
    <div className="settings-group">
      {props.title && <h2 className="settings-group__title">{props.title}</h2>}
      <div className="settings-group__body">{props.children}</div>
    </div>
  );
}

function Setting(props: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="setting">
      <div className="setting__text">
        <span className="setting__label">{props.label}</span>
        {props.hint && <span className="setting__hint">{props.hint}</span>}
      </div>
      <div className="setting__control">{props.children}</div>
    </div>
  );
}

/* General ---------------------------------------------------------------- */

type NotifyState = NotificationPermission | "unsupported";

function useNotifyPermission(): [NotifyState, () => Promise<NotifyState>] {
  const supported = typeof Notification !== "undefined";
  const [state, setState] = useState<NotifyState>(supported ? Notification.permission : "unsupported");
  const ask = async () => {
    if (!supported) return "unsupported" as const;
    const result = Notification.permission === "default" ? await Notification.requestPermission() : Notification.permission;
    setState(result);
    return result;
  };
  return [state, ask];
}

export function GeneralPage() {
  const prefs = usePrefs();
  const [permission, askPermission] = useNotifyPermission();
  const enable = async (key: "notifyDone" | "notifyAsk", on: boolean) => {
    if (on && (await askPermission()) !== "granted") return;
    setPrefs({ [key]: on });
  };
  const blocked = permission === "denied" || permission === "unsupported";

  return (
    <SettingsPanel title="General" description="How threads are listed and when Mugen gets your attention.">
      <Group title="Threads">
        <Setting label="Confirm before deleting" hint="Ask before a thread and its history are removed.">
          <Switch label="Confirm before deleting" checked={prefs.confirmDelete} onChange={(confirmDelete) => setPrefs({ confirmDelete })} />
        </Setting>
        <Setting label="Time in the sidebar" hint="How long ago a thread was active, or the time it was.">
          <Segmented
            label="Time in the sidebar"
            value={prefs.timeFormat}
            onChange={(timeFormat) => setPrefs({ timeFormat })}
            options={[
              { value: "relative", label: "5m ago" },
              { value: "clock", label: threadTime(new Date().toISOString(), "clock") },
            ]}
          />
        </Setting>
      </Group>

      <Group title="Notifications">
        <Setting
          label="When a turn finishes"
          hint="Only while Mugen is in the background."
        >
          <Switch
            label="Notify when a turn finishes"
            checked={prefs.notifyDone && permission === "granted"}
            disabled={blocked}
            onChange={(on) => void enable("notifyDone", on)}
          />
        </Setting>
        <Setting label="When an agent asks for permission" hint="For threads on Ask first.">
          <Switch
            label="Notify when an agent asks for permission"
            checked={prefs.notifyAsk && permission === "granted"}
            disabled={blocked}
            onChange={(on) => void enable("notifyAsk", on)}
          />
        </Setting>
        {blocked && (
          <p className="settings-note">
            {permission === "unsupported"
              ? "This browser can't show notifications."
              : "Notifications are blocked for Mugen. Allow them in your browser's site settings, then come back."}
          </p>
        )}
        {permission === "granted" && (
          <Setting label="Test" hint="Shows a notification now.">
            <Button
              size="sm"
              icon={<Bell size={14} />}
              onClick={() => new Notification("Mugen", { body: "Notifications are on.", icon: "/favicon.svg" })}
            >
              Send test
            </Button>
          </Setting>
        )}
      </Group>

      <Group title="Preferences on this device">
        <Setting label="Reset preferences" hint="Appearance, chat, diff and notification settings go back to their defaults.">
          <Button
            size="sm"
            onClick={() => {
              if (confirm("Reset every preference on this device to its default?")) resetPrefs();
            }}
          >
            Reset
          </Button>
        </Setting>
      </Group>
    </SettingsPanel>
  );
}

/* Appearance ------------------------------------------------------------- */

const ACCENTS: { id: Accent; label: string }[] = [
  { id: "snow", label: "Snow" },
  { id: "wisteria", label: "Wisteria" },
  { id: "ocean", label: "Ocean" },
  { id: "jade", label: "Jade" },
  { id: "amber", label: "Amber" },
  { id: "rose", label: "Rose" },
];

export function AppearancePage() {
  const prefs = usePrefs();
  return (
    <SettingsPanel title="Appearance" description="Theme, color and size. Saved on this device.">
      <Group>
        <Setting label="Theme" hint="System follows your computer's light or dark mode.">
          <Segmented
            label="Theme"
            value={prefs.theme}
            onChange={(theme) => setPrefs({ theme })}
            options={[
              { value: "dark", label: "Dark", icon: <Moon size={14} /> },
              { value: "light", label: "Light", icon: <Sun size={14} /> },
              { value: "system", label: "System", icon: <Monitor size={14} /> },
            ]}
          />
        </Setting>
        <Setting label="Style" hint="Winter: white accent, snow on the chat bar and frost. Night: the same black with wisteria.">
          <Segmented
            label="Style"
            value={prefs.style}
            onChange={(style) => setPrefs({ style, accent: style === "winter" ? "snow" : "wisteria" })}
            options={[
              { value: "winter", label: "Winter", icon: <Snowflake size={14} /> },
              { value: "night", label: "Night", icon: <Moon size={14} /> },
            ]}
          />
        </Setting>
        {prefs.style === "winter" && (
          <Setting label="Snowfall" hint="Snow falling onto the chat bar. Off when your system asks for less motion.">
            <Switch label="Snowfall" checked={prefs.snowfall === "on"} onChange={(on) => setPrefs({ snowfall: on ? "on" : "off" })} />
          </Setting>
        )}
        <Setting label="Accent" hint="Buttons, selection and focus.">
          <div className="swatches" role="radiogroup" aria-label="Accent">
            {ACCENTS.map((a) => (
              <button
                key={a.id}
                type="button"
                role="radio"
                aria-checked={prefs.accent === a.id}
                aria-label={a.label}
                title={a.label}
                className={`swatch swatch--${a.id}`}
                onClick={() => setPrefs({ accent: a.id })}
              />
            ))}
          </div>
        </Setting>
        <Setting label="Text size">
          <Segmented
            label="Text size"
            value={prefs.textSize}
            onChange={(textSize) => setPrefs({ textSize })}
            options={[
              { value: "small", label: "Small" },
              { value: "default", label: "Default" },
              { value: "large", label: "Large" },
            ]}
          />
        </Setting>
        <Setting label="Chat width" hint="Wide uses more of a large screen for the transcript and composer.">
          <Segmented
            label="Chat width"
            value={prefs.chatWidth}
            onChange={(chatWidth) => setPrefs({ chatWidth })}
            options={[
              { value: "normal", label: "Normal" },
              { value: "wide", label: "Wide" },
            ]}
          />
        </Setting>
      </Group>
    </SettingsPanel>
  );
}

/* Chat ------------------------------------------------------------------- */

export function ChatPage() {
  const prefs = usePrefs();
  return (
    <SettingsPanel title="Chat" description="Sending messages and how new threads start.">
      <Group>
        <Setting label="Send with" hint="Shift+Enter always adds a new line.">
          <Segmented
            label="Send with"
            value={prefs.sendKey}
            onChange={(sendKey) => setPrefs({ sendKey })}
            options={[
              { value: "enter", label: "Enter" },
              { value: "mod-enter", label: "Ctrl+Enter" },
            ]}
          />
        </Setting>
      </Group>
      <Group title="New threads">
        <Setting label="Model and effort" hint="What a new thread starts with. You can still change it in the composer.">
          <ModelPicker
            model={prefs.defaultModel}
            effort={prefs.defaultEffort}
            onModel={(defaultModel) => setPrefs({ defaultModel })}
            onEffort={(defaultEffort) => setPrefs({ defaultEffort })}
          />
        </Setting>
        <Setting label="Access" hint="What agents may do without asking.">
          <AccessPicker value={prefs.defaultAccess} onChange={(defaultAccess) => setPrefs({ defaultAccess })} />
        </Setting>
      </Group>
    </SettingsPanel>
  );
}

/* Diffs ------------------------------------------------------------------ */

export function DiffsPage() {
  const prefs = usePrefs();
  return (
    <SettingsPanel title="Diffs" description="How file changes look in the transcript and the Changes panel.">
      <Group>
        <Setting label="Wrap long lines" hint="Otherwise long lines scroll sideways.">
          <Switch label="Wrap long lines" checked={prefs.diffWrap} onChange={(diffWrap) => setPrefs({ diffWrap })} />
        </Setting>
        <Setting label="Colors" hint="Blue and orange are easier to tell apart with red-green color blindness.">
          <Segmented
            label="Diff colors"
            value={prefs.diffColors}
            onChange={(diffColors) => setPrefs({ diffColors })}
            options={[
              { value: "green-red", label: "Green / red" },
              { value: "blue-orange", label: "Blue / orange" },
            ]}
          />
        </Setting>
        <div className="setting setting--preview">
          <DiffView
            path="src/greet.ts"
            oldText={'export function greet(name: string) {\n  return "Hello " + name;\n}'}
            newText={'export function greet(name: string, excited = false) {\n  return `Hello ${name}${excited ? "!" : "."}` + " This line is long on purpose, to show how wrapping treats it.";\n}'}
          />
        </div>
      </Group>
    </SettingsPanel>
  );
}

/* Worktrees -------------------------------------------------------------- */

/** One line about a branch: its thread, its uncommitted files and what is not merged. */
function worktreeHint(w: MugenWorktree, thread: Thread | undefined): string {
  const parts = [thread ? `Thread: ${thread.title}` : "Thread deleted"];
  if (!w.path) parts.push("worktree removed");
  else if (w.changes > 0) parts.push(`${w.changes} uncommitted file${w.changes === 1 ? "" : "s"}`);
  const into = w.repoBranch ?? "the checked-out branch";
  parts.push(w.unmerged > 0 ? `${w.unmerged} commit${w.unmerged === 1 ? "" : "s"} not in ${into}` : `merged into ${into}`);
  return parts.join(" · ");
}

export function WorktreesPage(props: {
  worktrees: MugenWorktree[] | null;
  threads: Thread[];
  send: Send;
  onOpen: (id: string) => void;
}) {
  const { send } = props;
  useEffect(() => send({ t: "worktrees.list" }), [send, props.threads.length]);
  const repos = new Map<string, MugenWorktree[]>();
  for (const w of props.worktrees ?? []) repos.set(w.repo, [...(repos.get(w.repo) ?? []), w]);

  const remove = (w: MugenWorktree, deleteBranch: boolean) => {
    const lost = [
      w.path && w.changes > 0 ? `${w.changes} uncommitted file${w.changes === 1 ? "" : "s"}` : null,
      deleteBranch && w.unmerged > 0 ? `${w.unmerged} commit${w.unmerged === 1 ? "" : "s"} that ${w.repoBranch ?? "the checked-out branch"} doesn't have` : null,
    ].filter(Boolean);
    const what = deleteBranch ? `Delete branch ${w.branch}${w.path ? " and its worktree" : ""}?` : `Remove the worktree of ${w.branch}? The branch is kept.`;
    if (lost.length === 0 || confirm(`${what} This loses ${lost.join(" and ")}, and can't be undone.`)) {
      send({ t: "worktree.remove", repo: w.repo, branch: w.branch, deleteBranch });
    }
  };

  return (
    <SettingsPanel
      title="Worktrees"
      description="Branches Mugen made for threads with their own worktree. A thread's worktree goes when the thread is deleted, unless it has uncommitted changes; its branch stays until you delete it here."
      actions={
        <Button size="sm" variant="ghost" icon={<RefreshCw size={14} />} onClick={() => send({ t: "worktrees.list" })}>
          Refresh
        </Button>
      }
    >
      {!props.worktrees ? (
        <p className="settings-empty settings-empty--card">
          <Spinner /> Reading branches…
        </p>
      ) : repos.size === 0 ? (
        <p className="settings-empty settings-empty--card">
          No branches yet. Start a thread with Own worktree to give it one.
        </p>
      ) : (
        [...repos].map(([repo, list]) => (
          <Group key={repo} title={folderName(repo)}>
            {list.map((w) => {
              const thread = props.threads.find((t) => t.id === w.threadId);
              return (
                <div key={w.branch} className="setting">
                  <div className="setting__text">
                    <span className="setting__label setting__label--mono" title={w.path ?? repo}>
                      {w.branch}
                    </span>
                    <span className="setting__hint">{worktreeHint(w, thread)}</span>
                  </div>
                  <div className="setting__control setting__control--row">
                    {thread ? (
                      <Button size="sm" onClick={() => props.onOpen(thread.id)}>
                        Open thread
                      </Button>
                    ) : (
                      <>
                        {w.path && (
                          <Button size="sm" icon={<FolderX size={14} />} onClick={() => remove(w, false)}>
                            Remove worktree
                          </Button>
                        )}
                        <Button size="sm" variant="danger" icon={<Trash2 size={14} />} onClick={() => remove(w, true)}>
                          Delete branch
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </Group>
        ))
      )}
    </SettingsPanel>
  );
}

/* Archive ---------------------------------------------------------------- */

export function ArchivePage(props: { threads: Thread[]; send: Send; onOpen: (id: string) => void }) {
  const prefs = usePrefs();
  const archived = props.threads
    .filter((t) => t.archivedAt)
    .sort((a, b) => (b.archivedAt ?? "").localeCompare(a.archivedAt ?? ""));

  return (
    <SettingsPanel title="Archive" description="Threads you archived. They keep their history and can be restored.">
      {archived.length === 0 ? (
        <p className="settings-empty settings-empty--card">No archived threads. Archive one from its top bar.</p>
      ) : (
        <div className="settings-group__body">
          {archived.map((t) => (
            <div key={t.id} className="setting">
              <div className="setting__text">
                <span className="setting__label">{t.title}</span>
                <span className="setting__hint">
                  {threadProject(t)} · archived {relativeTime(t.archivedAt!) === "now" ? "just now" : `${relativeTime(t.archivedAt!)} ago`}
                </span>
              </div>
              <div className="setting__control setting__control--row">
                <Button
                  size="sm"
                  icon={<ArchiveRestore size={14} />}
                  onClick={() => {
                    props.send({ t: "thread.archive", threadId: t.id, archived: false });
                    props.onOpen(t.id);
                  }}
                >
                  Restore
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  icon={<Trash2 size={14} />}
                  onClick={() => {
                    if (!prefs.confirmDelete || confirm(`Delete "${t.title}"? Its history in Mugen is removed.`)) {
                      props.send({ t: "thread.delete", threadId: t.id });
                    }
                  }}
                >
                  Delete
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}
    </SettingsPanel>
  );
}

/* About ------------------------------------------------------------------ */

const REPO = "https://github.com/ryanmhildan/mugen";

export function AboutPage(props: { info: ServerInfo | null; send: Send }) {
  const { info, send } = props;
  const [copied, setCopied] = useState(false);
  useEffect(() => send({ t: "server.info" }), [send]);
  const updates = useUpdates();
  const update = updates.info;
  const busy = update ? ["checking", "downloading"].includes(update.state.status) : false;

  return (
    <SettingsPanel title="About" description="One desktop for your coding agents.">
      <div className="about-card">
        <Logo size={40} label="Mugen" />
        <div>
          <div className="about-card__name">Mugen</div>
          <div className="about-card__version">{info ? `Version ${info.version}` : <Spinner size={10} />}</div>
        </div>
      </div>
      {update && updates.bridge && (
        <Group>
          {update.enabled ? (
            <>
              <Setting label="Updates" hint={updateText(update.state)}>
                {update.state.status === "ready" ? (
                  <Button size="sm" variant="primary" icon={<Download size={14} />} onClick={() => void updates.bridge!.install()}>
                    Restart to update
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    icon={busy ? <Spinner size={12} /> : <RefreshCw size={14} />}
                    disabled={busy}
                    onClick={() => void updates.bridge!.check()}
                  >
                    Check now
                  </Button>
                )}
              </Setting>
              <Setting label="Check automatically" hint="When Mugen starts and every few hours. Updates come from GitHub Releases.">
                <Switch
                  checked={update.auto}
                  onChange={(on) => void updates.bridge!.setAuto(on)}
                  label="Check for updates automatically"
                />
              </Setting>
            </>
          ) : (
            <Setting label="Updates" hint="Updates work in the installed app. This copy runs from source.">
              <span />
            </Setting>
          )}
        </Group>
      )}
      <Group>
        <Setting label="Server" hint="Runs on this computer only.">
          <code className="setting__code">{info?.address ?? "…"}</code>
        </Setting>
        <Setting label="Data folder" hint="Threads and settings live here (mugen.db). Override with MUGEN_HOME.">
          <span className="setting__control--row">
            <code className="setting__code" title={info?.dataDir}>{info?.dataDir ?? "…"}</code>
            <Button
              size="sm"
              icon={<Copy size={14} />}
              disabled={!info}
              onClick={() => {
                if (!info) return;
                void navigator.clipboard.writeText(info.dataDir).then(() => {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                });
              }}
            >
              {copied ? "Copied" : "Copy"}
            </Button>
          </span>
        </Setting>
        <Setting label="Platform">
          <code className="setting__code">{info ? `${info.platform} · Node ${info.node}` : "…"}</code>
        </Setting>
        <Setting label="Source code" hint="Open source on GitHub.">
          <a className="ui-btn ui-btn--secondary ui-btn--sm" href={REPO} target="_blank" rel="noreferrer">
            <ExternalLink size={14} />
            GitHub
          </a>
        </Setting>
        <Setting label="Design system" hint="Tokens and components Mugen is built from.">
          <a className="ui-btn ui-btn--secondary ui-btn--sm" href="#/design">
            Open
          </a>
        </Setting>
      </Group>
      <p className="settings-note">
        Claude, Antigravity and Codex run through their own CLIs and your own sign-ins. Mugen never sees your
        credentials and is not affiliated with Anthropic, Google or OpenAI.
      </p>
    </SettingsPanel>
  );
}
