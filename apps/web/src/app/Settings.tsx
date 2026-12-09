import { useEffect, useState, type ComponentType, type ReactNode } from "react";
import {
  Archive,
  ArrowLeft,
  Bot,
  ChevronDown,
  FileDiff,
  GitBranch,
  Info,
  MessageSquareText,
  Palette,
  RefreshCw,
  Settings2,
  TriangleAlert,
} from "lucide-react";
import type { ClientMessage, MugenWorktree, ProviderId, ProviderInfo, ServerInfo, Thread } from "@mugen/contracts";
import { Badge, Button, IconButton, Input, ProviderMark, Spinner, Switch } from "../design/components.tsx";
import { relativeTime } from "./format.ts";
import { AboutPage, AppearancePage, ArchivePage, ChatPage, DiffsPage, GeneralPage, WorktreesPage } from "./SettingsPages.tsx";

type Send = (msg: ClientMessage) => void;

export type SettingsSection = "general" | "appearance" | "chat" | "diffs" | "providers" | "worktrees" | "archive" | "about";

/** Sidebar order. A group without a heading is set apart by space alone. */
const NAV: { heading: string | null; items: { id: SettingsSection; label: string; icon: ComponentType<{ size?: number }> }[] }[] = [
  {
    heading: null,
    items: [
      { id: "general", label: "General", icon: Settings2 },
      { id: "appearance", label: "Appearance", icon: Palette },
      { id: "chat", label: "Chat", icon: MessageSquareText },
      { id: "diffs", label: "Diffs", icon: FileDiff },
    ],
  },
  { heading: "Agents", items: [{ id: "providers", label: "Providers", icon: Bot }] },
  {
    heading: null,
    items: [
      { id: "worktrees", label: "Worktrees", icon: GitBranch },
      { id: "archive", label: "Archive", icon: Archive },
      { id: "about", label: "About", icon: Info },
    ],
  },
];

const SECTIONS = new Set<string>(NAV.flatMap((g) => g.items.map((i) => i.id)));

/** The section in a #/settings/<section> link; #/settings alone opens General. */
export function sectionFromHash(hash: string): SettingsSection {
  const id = hash.split("/")[2] ?? "general";
  return (SECTIONS.has(id) ? id : "general") as SettingsSection;
}

/** Settings, opened at #/settings/<section>. Only settings that take effect are listed. */
export function SettingsScreen(props: {
  section: SettingsSection;
  providers: ProviderInfo[];
  threads: Thread[];
  serverInfo: ServerInfo | null;
  worktrees: MugenWorktree[] | null;
  send: Send;
  onBack: () => void;
  onOpenThread: (id: string) => void;
}) {
  const archived = props.threads.filter((t) => t.archivedAt).length;
  return (
    <div className="settings">
      <aside className="settings-nav">
        <button type="button" className="settings-nav__back" onClick={props.onBack}>
          <ArrowLeft size={16} />
          Back to app
        </button>
        <nav aria-label="Settings" className="settings-nav__groups">
          {NAV.map((group, i) => (
            <div key={i} className="settings-nav__group">
              {group.heading && <div className="settings-nav__heading">{group.heading}</div>}
              {group.items.map(({ id, label, icon: Icon }) => (
                <a
                  key={id}
                  href={`#/settings/${id}`}
                  className="settings-nav__item"
                  aria-current={props.section === id ? "page" : undefined}
                >
                  <Icon size={16} />
                  {label}
                  {id === "archive" && archived > 0 && <span className="settings-nav__count">{archived}</span>}
                </a>
              ))}
            </div>
          ))}
        </nav>
      </aside>
      <main className="settings-main">
        {props.section === "general" && <GeneralPage />}
        {props.section === "appearance" && <AppearancePage />}
        {props.section === "chat" && <ChatPage />}
        {props.section === "diffs" && <DiffsPage />}
        {props.section === "providers" && <ProvidersPanel providers={props.providers} send={props.send} />}
        {props.section === "worktrees" && (
          <WorktreesPage worktrees={props.worktrees} threads={props.threads} send={props.send} onOpen={props.onOpenThread} />
        )}
        {props.section === "archive" && <ArchivePage threads={props.threads} send={props.send} onOpen={props.onOpenThread} />}
        {props.section === "about" && <AboutPage info={props.serverInfo} send={props.send} />}
      </main>
    </div>
  );
}

/** How each agent's CLI is named and how its account works, for the provider card. */
const AGENT_TEXT: Record<
  ProviderId,
  {
    cli: string;
    account: string;
    /** The sign-in button while signed in: OpenCode adds providers rather than switching. */
    switchLabel?: string;
    /** Signing out also signs the CLI out on this computer, so the card asks first. */
    confirmSignOut?: string;
  }
> = {
  claude: {
    cli: "claude",
    account: "Signing in happens in the Claude Code login window. Mugen never sees your credentials.",
    confirmSignOut: "Claude Code",
  },
  antigravity: { cli: "agy", account: "Signing in, switching and signing out happen in the Antigravity CLI window." },
  codex: {
    cli: "codex",
    account: "Signing in happens through codex login, with your ChatGPT account. Mugen never sees your credentials.",
    confirmSignOut: "Codex",
  },
  opencode: {
    cli: "opencode",
    account:
      "OpenCode signs in to each provider, or keeps its API key, in its own terminal prompts. Mugen only lists the models it offers.",
    switchLabel: "Add provider",
  },
  kiro: { cli: "kiro-cli", account: "Signing in happens in the Kiro CLI login window. Mugen never sees your credentials." },
  grok: { cli: "grok", account: "Signing in happens in the Grok Build login window. Mugen never sees your credentials." },
  muse: { cli: "muse", account: "Signing in happens in the Muse Code login window. Mugen never sees your credentials." },
};

function useNow(ms = 30_000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

function ProvidersPanel({ providers, send }: { providers: ProviderInfo[]; send: Send }) {
  const now = useNow();
  const checking = providers.some((p) => p.busy === "checking");
  const checked = providers
    .map((p) => p.status?.checkedAt)
    .filter((t): t is string => Boolean(t))
    .sort()[0];
  const [open, setOpen] = useState<string | null>(null);

  return (
    <section className="settings-panel">
      <header className="settings-panel__head">
        <div>
          <h1>Providers</h1>
          <p>Coding agents Mugen runs, each through its own CLI and your own sign-in.</p>
        </div>
        <span className="spacer" />
        <span className="settings-checked">
          {checking ? "Checking…" : checked ? `Checked ${relativeTime(checked, now) === "now" ? "just now" : `${relativeTime(checked, now)} ago`}` : ""}
        </span>
        <IconButton label="Check again" disabled={checking} onClick={() => send({ t: "providers.refresh" })}>
          <RefreshCw size={15} className={checking ? "spin" : undefined} />
        </IconButton>
      </header>

      <div className="provider-list">
        {providers.length === 0 && (
          <p className="settings-empty">
            <Spinner /> Loading providers…
          </p>
        )}
        {providers.map((p) => (
          <ProviderCard
            key={p.id}
            info={p}
            send={send}
            expanded={open === p.id}
            onToggle={() => setOpen(open === p.id ? null : p.id)}
          />
        ))}
      </div>
    </section>
  );
}

function statusLine(info: ProviderInfo): { tone: "success" | "danger" | "neutral"; text: string } {
  const s = info.status;
  if (!s) return { tone: "neutral", text: "Checking…" };
  if (!s.installed) return { tone: "danger", text: "Not installed" };
  if (!s.compatible) return { tone: "danger", text: "Update required" };
  if (s.signedIn === true) {
    return { tone: "success", text: ["Authenticated", s.plan].filter(Boolean).join(" · ") };
  }
  if (s.signedIn === false) return { tone: "danger", text: "Not signed in" };
  return { tone: "neutral", text: "Sign-in unknown" };
}

function ProviderCard(props: { info: ProviderInfo; send: Send; expanded: boolean; onToggle: () => void }) {
  const { info, send } = props;
  const s = info.status;
  const name = info.settings.displayName || info.label;
  const line = statusLine(info);
  const busy = info.busy;
  const patch = (p: Partial<ProviderInfo["settings"]>) => send({ t: "provider.settings", id: info.id, patch: p });
  const act = (action: "signIn" | "signOut" | "update") => send({ t: "provider.action", id: info.id, action });
  const bodyId = `provider-${info.id}`;

  return (
    <article className={`provider-card ${info.settings.enabled ? "" : "provider-card--off"}`}>
      <div className="provider-card__head">
        <button
          type="button"
          className="provider-card__toggle"
          aria-expanded={props.expanded}
          aria-controls={bodyId}
          onClick={props.onToggle}
        >
          <span className="provider-card__mark">
            <ProviderMark provider={info.id} size={18} />
          </span>
          <span className="provider-card__title">
            <span className="provider-card__name">
              {name}
              {s?.version && <span className="provider-card__version">v{s.version}</span>}
            </span>
            <span className={`provider-status provider-status--${line.tone}`}>
              {busy === "checking" ? <Spinner size={9} /> : <span className="provider-status__dot" />}
              {line.text}
            </span>
          </span>
          <ChevronDown size={16} className="provider-card__chevron" />
        </button>
        <Switch
          label={`Use ${name}`}
          checked={info.settings.enabled}
          onChange={(enabled) => patch({ enabled })}
        />
      </div>

      {props.expanded && (
        <div className="provider-card__body" id={bodyId}>
          {s?.message && (
            <p className="provider-note" role="status">
              <TriangleAlert size={14} />
              {s.message}
            </p>
          )}

          <Row label="Display name" hint={`Shown in the model picker instead of “${info.label}”.`}>
            <SavedInput
              value={info.settings.displayName}
              placeholder={info.label}
              ariaLabel="Display name"
              onSave={(displayName) => patch({ displayName })}
            />
          </Row>

          <Row label="Runtime" hint={s?.binary ? <code>{s.binary}</code> : "Not found"}>
            <span className="provider-row__value">
              {s?.installed ? (
                <Badge tone={s.compatible ? "success" : "danger"} dot>
                  {s.compatible ? "Installed" : "Too old"}
                  {s.version ? ` · ${s.version}` : ""}
                </Badge>
              ) : (
                <Badge tone="danger" dot>Not installed</Badge>
              )}
              {s?.installed && (
                <Button size="sm" disabled={busy !== null} onClick={() => act("update")}>
                  {busy === "update" ? <><Spinner size={10} /> Updating…</> : "Update"}
                </Button>
              )}
            </span>
          </Row>

          <Row
            label="Account"
            hint={AGENT_TEXT[info.id].account}
          >
            <span className="provider-row__value">
              {s?.signedIn ? (
                <span className="provider-account">
                  <span>{s.account ?? "Signed in"}</span>
                  {s.plan && <span className="provider-account__plan">{s.plan}</span>}
                </span>
              ) : (
                <span className="provider-account provider-account--none">
                  {s?.signedIn === false ? "Not signed in" : "Unknown"}
                </span>
              )}
              {s?.signedIn ? (
                <>
                  <Button size="sm" disabled={!s.compatible || busy !== null} onClick={() => act("signIn")}>
                    {AGENT_TEXT[info.id].switchLabel ?? "Change account"}
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    disabled={!s.compatible || busy !== null}
                    onClick={() => {
                      const cli = AGENT_TEXT[info.id].confirmSignOut;
                      if (!cli || confirm(`Sign out of ${name}? ${cli} will sign out on this computer too.`)) {
                        act("signOut");
                      }
                    }}
                  >
                    {busy === "signOut" ? "Signing out…" : "Sign out"}
                  </Button>
                </>
              ) : (
                <Button
                  size="sm"
                  variant="primary"
                  disabled={!s?.installed || !s.compatible || busy !== null}
                  onClick={() => act("signIn")}
                >
                  Sign in
                </Button>
              )}
            </span>
          </Row>

          <Row label="Binary path" hint="Leave empty to find it automatically.">
            <SavedInput
              value={info.settings.binaryPath}
              placeholder={s?.binary ?? AGENT_TEXT[info.id].cli}
              ariaLabel="Binary path"
              mono
              onSave={(binaryPath) => patch({ binaryPath })}
            />
          </Row>
        </div>
      )}
    </article>
  );
}

function Row(props: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="provider-row">
      <div className="provider-row__text">
        <span className="provider-row__label">{props.label}</span>
        {props.hint && <span className="provider-row__hint">{props.hint}</span>}
      </div>
      <div className="provider-row__control">{props.children}</div>
    </div>
  );
}

/** A text field that saves on Enter or when it loses focus. */
function SavedInput(props: {
  value: string;
  placeholder?: string;
  ariaLabel: string;
  mono?: boolean;
  onSave: (v: string) => void;
}) {
  const [value, setValue] = useState(props.value);
  useEffect(() => setValue(props.value), [props.value]);
  const save = () => {
    if (value.trim() !== props.value) props.onSave(value.trim());
  };
  return (
    <Input
      value={value}
      placeholder={props.placeholder}
      aria-label={props.ariaLabel}
      className={props.mono ? "ui-input--mono" : undefined}
      onChange={(e) => setValue(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") {
          setValue(props.value);
          e.currentTarget.blur();
        }
      }}
    />
  );
}
