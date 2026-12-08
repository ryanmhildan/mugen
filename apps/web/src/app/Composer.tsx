import { useEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { ArrowUp, Square } from "lucide-react";
import type { Effort, PermissionMode, ProviderId } from "@mugen/contracts";
import { IconButton } from "../design/components.tsx";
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
  /** Shown under the box on the left, such as the project folder. */
  footerStart?: ReactNode;
}) {
  const area = useRef<HTMLTextAreaElement>(null);
  const { sendKey } = usePrefs();
  const canSubmit = (props.canSubmit ?? true) && props.draft.trim().length > 0 && !props.running;

  // Grow with the text, up to a limit.
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 240)}px`;
  }, [props.draft]);

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (isSendKey(e, sendKey) && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (canSubmit) props.onSubmit();
    }
  };

  return (
    <div className="composer-wrap">
      {props.above}
      <div className="composer" onClick={(e) => e.target === e.currentTarget && area.current?.focus()}>
        <textarea
          ref={area}
          value={props.draft}
          onChange={(e) => props.onDraft(e.target.value)}
          onKeyDown={onKey}
          placeholder={props.placeholder ?? "Ask anything"}
          aria-label="Message"
          rows={2}
          autoFocus={props.autoFocus}
        />
        <div className="composer-bar">
          <span className="spacer" />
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
      <div className="composer-footer">
        {props.footerStart}
        <span className="spacer" />
        <AccessPicker value={props.mode} onChange={props.onMode} />
      </div>
    </div>
  );
}
