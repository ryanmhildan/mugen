import { useMemo, useState } from "react";
import { ArrowRight, Check, Eye, FilePen, Hand, Search, ShieldOff } from "lucide-react";
import {
  EFFORTS,
  DYNAMIC_PROVIDERS,
  allModels,
  PERMISSION_MODES,
  PROVIDERS,
  effortFor,
  findModel,
  type Effort,
  type FlowSetup,
  type PermissionMode,
  type ProviderId,
} from "@mugen/contracts";
import { Button, MenuItem, MenuLabel, Popover, ProviderMark } from "../design/components.tsx";
import { useProviders } from "./providers.ts";

const shortLabel = (id: string) =>
  findModel(id)?.label.replace(/^Claude /, "") ?? id;

const effortLabel = (e: Effort) => EFFORTS.find((x) => x.id === e)?.label ?? e;

/**
 * Model and reasoning effort in one panel: providers on the left rail,
 * their models in the middle, effort on the right.
 */
export function ModelPicker(props: {
  model: string;
  effort: Effort;
  onModel: (id: string) => void;
  onEffort: (e: Effort) => void;
  /** Set for an existing thread: picking another provider hands the thread over. */
  threadProvider?: ProviderId;
  /** A turn is running: providers can't change until it ends. */
  running?: boolean;
}) {
  const current = findModel(props.model);
  const currentProvider = current?.provider ?? "claude";
  const [open, setOpen] = useState(false);
  const [provider, setProvider] = useState<ProviderId>(currentProvider);
  const [query, setQuery] = useState("");
  const crossing = props.threadProvider !== undefined && provider !== props.threadProvider;
  const locked = crossing && props.running;
  const effort = effortFor(props.model, props.effort);
  const providers = useProviders();
  // A thread keeps its provider in the rail even if it was turned off later.
  const rail = PROVIDERS.filter((p) => providers.enabled(p.id) || p.id === props.threadProvider);

  const models = useMemo(
    () =>
      allModels().filter(
        (m) => m.provider === provider && m.label.toLowerCase().includes(query.trim().toLowerCase()),
      ),
    // providers.list: models of providers like OpenCode arrive with it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [provider, query, providers.list],
  );
  const noEffort = current?.efforts.length === 0;

  const toggle = () => {
    if (!open) setProvider(currentProvider);
    setOpen(!open);
  };

  return (
    <Popover
      open={open}
      onClose={() => setOpen(false)}
      side="top"
      align="start"
      width={520}
      trigger={
        <button
          type="button"
          className="model-trigger"
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={toggle}
        >
          <ProviderMark provider={currentProvider} size={15} />
          <span className="model-trigger__name">{shortLabel(props.model)}</span>
          {!noEffort && <span className="model-trigger__effort">{effortLabel(effort)}</span>}
        </button>
      }
    >
      <div className="model-panel">
        <div className="model-rail" role="tablist" aria-label="Providers">
          {rail.map((p) => (
            <button
              key={p.id}
              type="button"
              role="tab"
              aria-selected={provider === p.id}
              aria-label={providers.name(p.id)}
              title={providers.name(p.id)}
              className="model-rail__item"
              onClick={() => setProvider(p.id)}
            >
              <ProviderMark provider={p.id} size={17} />
            </button>
          ))}
        </div>

        <div className="model-list">
          <div className="model-search">
            <Search size={14} />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search models…"
              aria-label="Search models"
            />
          </div>
          {locked ? (
            <p className="model-empty">
              Wait for this turn to finish, or stop it, to switch to {providers.name(provider)}.
            </p>
          ) : !providers.enabled(provider) ? (
            <p className="model-empty">
              {providers.name(provider)} is turned off. Turn it on in <a href="#/settings">Settings</a>.
            </p>
          ) : (
            <div role="menu">
              {crossing && (
                <p className="model-handoff">
                  Switching hands this thread to {providers.name(provider)}: a new session that gets the
                  conversation so far.
                </p>
              )}
              {models.map((m) => (
                <MenuItem
                  key={m.id}
                  icon={<ProviderMark provider={m.provider} />}
                  label={m.label}
                  selected={m.id === props.model}
                  onSelect={() => props.onModel(m.id)}
                />
              ))}
              {models.length === 0 && (
                <p className="model-empty">
                  {query.trim() || !DYNAMIC_PROVIDERS.includes(provider)
                    ? "No model matches."
                    : `${providers.name(provider)} offers no models yet. Install it or sign in, then refresh it in `}
                  {!query.trim() && DYNAMIC_PROVIDERS.includes(provider) && <a href="#/settings/providers">Settings</a>}
                </p>
              )}
            </div>
          )}
        </div>

        <div className="model-effort">
          <div className="model-effort__head">
            <span>Reasoning</span>
            <span className="model-effort__model" title={shortLabel(props.model)}>
              {shortLabel(props.model)}
            </span>
          </div>
          {noEffort && <p className="model-empty">This model has no reasoning setting in Mugen.</p>}
          <div role="menu">
            {EFFORTS.filter((e) => current?.efforts.includes(e.id) ?? true).map((e) => (
              <button
                key={e.id}
                type="button"
                role="menuitemradio"
                aria-checked={e.id === effort}
                className="model-effort__item"
                onClick={() => props.onEffort(e.id)}
              >
                <span>{e.label}</span>
                {e.id === effort && <Check size={14} />}
              </button>
            ))}
          </div>
        </div>
      </div>
    </Popover>
  );
}

const MODE_ICONS: Record<PermissionMode, typeof Eye> = {
  plan: Eye,
  default: Hand,
  acceptEdits: FilePen,
  bypassPermissions: ShieldOff,
};

const MODE_HINTS: Record<PermissionMode, string> = {
  plan: "Reads and plans. Changes nothing.",
  default: "Asks you before it edits files or runs commands.",
  acceptEdits: "Edits files and runs file commands like mkdir. Other commands are refused.",
  bypassPermissions: "Edits files and runs commands without asking.",
};

export function AccessPicker(props: { value: PermissionMode; onChange: (m: PermissionMode) => void; side?: "top" | "bottom" }) {
  const [open, setOpen] = useState(false);
  const current = PERMISSION_MODES.find((m) => m.id === props.value)!;
  const Icon = MODE_ICONS[props.value];

  return (
    <Popover
      open={open}
      onClose={() => setOpen(false)}
      side={props.side ?? "bottom"}
      align="end"
      width={300}
      trigger={
        <button type="button" className="chip" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
          <Icon size={14} />
          {current.label}
        </button>
      }
    >
      <MenuLabel>Access</MenuLabel>
      <div role="menu">
        {PERMISSION_MODES.map((m) => {
          const ModeIcon = MODE_ICONS[m.id];
          return (
            <MenuItem
              key={m.id}
              icon={<ModeIcon size={14} />}
              label={
                <span className="picker-mode">
                  <span>{m.label}</span>
                  <span className="picker-mode__hint">{MODE_HINTS[m.id]}</span>
                </span>
              }
              selected={m.id === props.value}
              onSelect={() => {
                props.onChange(m.id);
                setOpen(false);
              }}
            />
          );
        })}
      </div>
    </Popover>
  );
}

/**
 * Research → Review → Execute: the research model works read-only and writes
 * a plan; after the user approves it, the execute model builds it.
 */
export function FlowPicker(props: {
  setup: FlowSetup;
  onChange: (setup: FlowSetup) => void;
  onOff: () => void;
}) {
  const [open, setOpen] = useState(false);
  const providers = useProviders();
  const models = allModels().filter((m) => providers.enabled(m.provider));
  const research = findModel(props.setup.research.model);
  const execute = findModel(props.setup.execute.model);

  const column = (
    label: string,
    hint: string,
    current: string,
    pick: (id: string) => void,
  ) => (
    <div className="flow-col">
      <MenuLabel>{label}</MenuLabel>
      <p className="flow-col__hint">{hint}</p>
      <div role="menu">
        {models.map((m) => (
          <MenuItem
            key={m.id}
            icon={<ProviderMark provider={m.provider} />}
            label={m.label}
            selected={m.id === current}
            onSelect={() => pick(m.id)}
          />
        ))}
      </div>
    </div>
  );

  return (
    <Popover
      open={open}
      onClose={() => setOpen(false)}
      side="top"
      align="start"
      width={540}
      trigger={
        <button
          type="button"
          className="model-trigger"
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          title="Research → Review → Execute"
        >
          {research && <ProviderMark provider={research.provider} size={15} />}
          <span className="model-trigger__name">{shortLabel(props.setup.research.model)}</span>
          <ArrowRight size={13} className="flow-arrow" />
          {execute && <ProviderMark provider={execute.provider} size={15} />}
          <span className="model-trigger__name">{shortLabel(props.setup.execute.model)}</span>
        </button>
      }
    >
      <div className="flow-panel">
        {column("Research", "Reads and plans. Changes nothing.", props.setup.research.model, (id) =>
          props.onChange({ ...props.setup, research: { model: id, effort: effortFor(id, props.setup.research.effort) } }),
        )}
        {column("Execute", "Builds the plan after you approve it.", props.setup.execute.model, (id) =>
          props.onChange({
            ...props.setup,
            execute: { ...props.setup.execute, model: id, effort: effortFor(id, props.setup.execute.effort) },
          }),
        )}
      </div>
      <div className="flow-foot">
        <span>Execute uses the access level below. Both steps use high reasoning.</span>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            setOpen(false);
            props.onOff();
          }}
        >
          Turn off
        </Button>
      </div>
    </Popover>
  );
}
