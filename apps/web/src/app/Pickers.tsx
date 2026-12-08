import { useMemo, useState } from "react";
import { Check, Eye, FilePen, Search, ShieldOff } from "lucide-react";
import {
  EFFORTS,
  MODELS,
  PERMISSION_MODES,
  PROVIDERS,
  effortFor,
  findModel,
  type Effort,
  type PermissionMode,
  type ProviderId,
} from "@mugen/contracts";
import { MenuItem, MenuLabel, Popover, ProviderMark } from "../design/components.tsx";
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
  /** Set for an existing thread: its session can't move to another provider yet. */
  lockedProvider?: ProviderId;
}) {
  const current = findModel(props.model);
  const currentProvider = current?.provider ?? "claude";
  const [open, setOpen] = useState(false);
  const [provider, setProvider] = useState<ProviderId>(currentProvider);
  const [query, setQuery] = useState("");
  const locked = props.lockedProvider !== undefined && provider !== props.lockedProvider;
  const effort = effortFor(props.model, props.effort);
  const providers = useProviders();
  // A thread keeps its provider in the rail even if it was turned off later.
  const rail = PROVIDERS.filter((p) => providers.enabled(p.id) || p.id === props.lockedProvider);

  const models = useMemo(
    () =>
      MODELS.filter(
        (m) => m.provider === provider && m.label.toLowerCase().includes(query.trim().toLowerCase()),
      ),
    [provider, query],
  );

  const toggle = () => {
    if (!open) setProvider(currentProvider);
    setOpen(!open);
  };

  return (
    <Popover
      open={open}
      onClose={() => setOpen(false)}
      side="top"
      align="end"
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
          <span className="model-trigger__effort">{effortLabel(effort)}</span>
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
              This thread runs on {providers.name(props.lockedProvider!)}.
              Start a new thread to use these models.
            </p>
          ) : !providers.enabled(provider) ? (
            <p className="model-empty">
              {providers.name(provider)} is turned off. Turn it on in <a href="#/settings">Settings</a>.
            </p>
          ) : (
            <div role="menu">
              {models.map((m) => (
                <MenuItem
                  key={m.id}
                  icon={<ProviderMark provider={m.provider} />}
                  label={m.label}
                  selected={m.id === props.model}
                  onSelect={() => props.onModel(m.id)}
                />
              ))}
              {models.length === 0 && <p className="model-empty">No model matches.</p>}
            </div>
          )}
        </div>

        <div className="model-effort">
          <div className="model-effort__head">
            <span>Reasoning</span>
            <span className="model-effort__model">{shortLabel(props.model)}</span>
          </div>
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
  acceptEdits: FilePen,
  bypassPermissions: ShieldOff,
};

const MODE_HINTS: Record<PermissionMode, string> = {
  plan: "Reads and plans. Changes nothing.",
  acceptEdits: "Edits files and runs file commands like mkdir. Other commands are refused.",
  bypassPermissions: "Edits files and runs commands without asking.",
};

export function AccessPicker(props: { value: PermissionMode; onChange: (m: PermissionMode) => void }) {
  const [open, setOpen] = useState(false);
  const current = PERMISSION_MODES.find((m) => m.id === props.value)!;
  const Icon = MODE_ICONS[props.value];

  return (
    <Popover
      open={open}
      onClose={() => setOpen(false)}
      side="bottom"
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
