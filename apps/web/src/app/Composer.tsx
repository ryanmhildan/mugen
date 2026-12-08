import { useEffect, useId, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent, type ReactNode } from "react";
import { ArrowUp, FileText, Plus, Square, X } from "lucide-react";
import { IMAGE_TYPES, type Effort, type PermissionMode, type ProviderId } from "@mugen/contracts";
import type { DraftImages } from "./draftImages.ts";
import { splitPath, type MentionSource } from "./mention.ts";
import { useMentions } from "./useMentions.ts";
import type { SlashCommand } from "./slash.ts";
import { useSlash } from "./useSlash.ts";
import { Badge, Frost, IconButton, Snowfall } from "../design/components.tsx";
import { AccessPicker, ModelPicker } from "./Pickers.tsx";
import { isSendKey, usePrefs } from "./prefs.ts";

export function Composer(props: {
  draft: string;
  onDraft: (v: string) => void;
  onSubmit: () => void;
  onStop?: () => void;
  running?: boolean;
  model: string;
  onModel: (id: string) => void;
  effort: Effort;
  onEffort: (e: Effort) => void;
  threadProvider?: ProviderId;
  /** Replaces the model picker, e.g. with the flow picker. */
  modelSlot?: ReactNode;
  /** Shown above the box, e.g. the review card of a flow. */
  above?: ReactNode;
  mode: PermissionMode;
  onMode: (m: PermissionMode) => void;
  placeholder?: string;
  canSubmit?: boolean;
  autoFocus?: boolean;
  /** Shown above the message box, such as the project folder. */
  context?: ReactNode;
  /** Images to send with the message; paste, drop or the attach button add them. */
  attach?: DraftImages;
  /** The folder whose files @ can mention. */
  mentions?: MentionSource;
  /** What a message starting with / can run or send. */
  commands?: SlashCommand[];
}) {
  const area = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [dropping, setDropping] = useState(false);
  const { sendKey, style, snowfall } = usePrefs();
  const attach = props.attach;
  const hasImages = (attach?.images.length ?? 0) > 0;
  const canSubmit = (props.canSubmit ?? true) && (props.draft.trim().length > 0 || hasImages) && !props.running;
  const mention = useMentions(props.mentions, props.draft, props.onDraft, area);
  const slash = useSlash(props.commands, props.draft, props.onDraft, area);
  const listId = useId();
  const menuOpen = mention.open || slash.open;
  const activeOption = slash.open ? slash.active : mention.active;
  // Winter: snow falls onto the chat bar, unless a card above it needs the room.
  const frosted = style === "winter";
  const snowing = frosted && snowfall === "on" && !props.above && !menuOpen;

  const files = (list: DataTransfer | null) => Array.from(list?.files ?? []);
  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const pasted = files(e.clipboardData);
    if (!attach || pasted.length === 0) return;
    e.preventDefault();
    void attach.add(pasted);
  };
  const carriesFiles = (e: DragEvent) => attach && e.dataTransfer.types.includes("Files");
  const onDragOver = (e: DragEvent<HTMLDivElement>) => {
    if (!carriesFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    setDropping(true);
  };
  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    setDropping(false);
    if (!carriesFiles(e)) return;
    e.preventDefault();
    void attach?.add(files(e.dataTransfer));
  };

  // Grow with the text, up to a limit.
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 240)}px`;
  }, [props.draft]);

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (slash.onKey(e) || mention.onKey(e)) return;
    if (isSendKey(e, sendKey) && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (canSubmit) props.onSubmit();
    }
  };

  return (
    <div className="composer-wrap">
      {props.above}
      {slash.open && (
        <div className="ui-popover mention-menu" id={listId} role="listbox" aria-label="Commands">
          {slash.matches.map((cmd, i) => (
            <button
              key={`${cmd.tag}:${cmd.name}`}
              type="button"
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === slash.active}
              className="ui-menu-item mention-menu__item slash-menu__item"
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => slash.setActive(i)}
              onClick={() => slash.pick(cmd)}
            >
              <span className="slash-menu__name">
                /{cmd.name}
                {cmd.hint && <span className="slash-menu__hint">{cmd.hint}</span>}
              </span>
              <span className="slash-menu__desc">{cmd.description}</span>
              <Badge>{cmd.tag}</Badge>
            </button>
          ))}
        </div>
      )}
      {mention.open && !slash.open && (
        <div className="ui-popover mention-menu" id={listId} role="listbox" aria-label="Files">
          {mention.files.map((path, i) => {
            const { dir, name } = splitPath(path);
            return (
              <button
                key={path}
                type="button"
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === mention.active}
                className="ui-menu-item mention-menu__item"
                // Keep the focus in the message box.
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => mention.setActive(i)}
                onClick={() => mention.pick(path)}
              >
                <FileText size={14} />
                <span className="ui-menu-item__label">
                  {name}
                  {dir && <span className="mention-menu__dir">{dir}</span>}
                </span>
              </button>
            );
          })}
        </div>
      )}
      <div className="composer-shell">
      {snowing && <Snowfall pile className="composer-snow" />}
      {props.context && <div className="composer-context">{props.context}</div>}
      <div
        className="composer"
        data-dropping={dropping || undefined}
        onClick={(e) => e.target === e.currentTarget && area.current?.focus()}
        onDragOver={onDragOver}
        onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setDropping(false)}
        onDrop={onDrop}
      >
        {frosted && <Frost className="composer-frost" />}
        {hasImages && attach && (
          <ul className="composer-images" aria-label="Attached images">
            {attach.images.map((img) => (
              <li key={img.key} className="composer-image">
                <img src={img.url} alt={img.name} title={img.name} />
                <IconButton label={`Remove ${img.name}`} size="sm" tone="round" className="composer-image__remove" onClick={() => attach.remove(img.key)}>
                  <X size={12} />
                </IconButton>
              </li>
            ))}
          </ul>
        )}
        <textarea
          ref={area}
          value={props.draft}
          onChange={(e) => {
            props.onDraft(e.target.value);
            mention.trackCaret();
            slash.trackCaret();
          }}
          onSelect={() => {
            mention.trackCaret();
            slash.trackCaret();
          }}
          onKeyDown={onKey}
          role={props.mentions || props.commands ? "combobox" : undefined}
          aria-expanded={props.mentions || props.commands ? menuOpen : undefined}
          aria-controls={menuOpen ? listId : undefined}
          aria-autocomplete={props.mentions || props.commands ? "list" : undefined}
          aria-activedescendant={menuOpen ? `${listId}-${activeOption}` : undefined}
          onPaste={onPaste}
          placeholder={props.placeholder ?? (props.mentions ? "Ask anything, @ to mention a file" : "Ask anything")}
          aria-label="Message"
          rows={2}
          autoFocus={props.autoFocus}
        />
        {attach?.note && <p className="composer-note" role="alert">{attach.note}</p>}
        <div className="composer-bar">
          {attach && (
            <>
              <IconButton label="Attach images" onClick={() => picker.current?.click()}>
                <Plus size={16} />
              </IconButton>
              <input
                ref={picker}
                type="file"
                accept={IMAGE_TYPES.join(",")}
                multiple
                hidden
                onChange={(e) => {
                  void attach.add(Array.from(e.target.files ?? []));
                  e.target.value = "";
                }}
              />
            </>
          )}
          {props.modelSlot ?? (
            <ModelPicker
              model={props.model}
              effort={props.effort}
              onModel={props.onModel}
              onEffort={props.onEffort}
              threadProvider={props.threadProvider}
              running={props.running}
            />
          )}
          <span className="spacer" />
          <AccessPicker value={props.mode} onChange={props.onMode} side="top" />
          {props.running ? (
            <IconButton label="Stop" tone="round" className="composer-send" onClick={props.onStop}>
              <Square size={11} fill="currentColor" />
            </IconButton>
          ) : (
            <IconButton label="Send" tone="round" className="composer-send" disabled={!canSubmit} onClick={props.onSubmit}>
              <ArrowUp size={16} />
            </IconButton>
          )}
        </div>
        </div>
      </div>
    </div>
  );
}
