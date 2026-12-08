import { useEffect, useState, type KeyboardEvent, type RefObject } from "react";
import { dropCommand, insertCommand, rankCommands, slashAt, type SlashCommand } from "./slash.ts";

/**
 * The / menu of a composer: the commands matching what follows the "/", the
 * highlighted one, and the keys that move through them.
 */
export function useSlash(
  commands: SlashCommand[] | undefined,
  draft: string,
  onDraft: (text: string) => void,
  area: RefObject<HTMLTextAreaElement | null>,
) {
  const [caret, setCaret] = useState(0);
  const [index, setIndex] = useState(0);
  // Escape closes the menu until the message no longer starts with "/".
  const [dismissed, setDismissed] = useState(false);

  const query = commands ? slashAt(draft, Math.min(caret, draft.length)) : null;
  useEffect(() => {
    if (query === null) setDismissed(false);
    setIndex(0);
  }, [query]);

  const matches = query !== null && !dismissed && commands ? rankCommands(commands, query) : [];
  const open = matches.length > 0;
  const active = Math.min(index, Math.max(matches.length - 1, 0));

  const trackCaret = () => setCaret(area.current?.selectionStart ?? 0);

  const place = (text: string, at: number) => {
    onDraft(text);
    setCaret(at);
    requestAnimationFrame(() => {
      const el = area.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(at, at);
    });
  };

  const pick = (command: SlashCommand) => {
    if (command.run) {
      const rest = dropCommand(draft);
      place(rest, rest.length);
      command.run();
    } else {
      const next = insertCommand(draft, command.name);
      place(next.text, next.caret);
    }
  };

  /** Handles the keys of an open menu. True when the key was used. */
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (!open || e.nativeEvent.isComposing) return false;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const step = e.key === "ArrowDown" ? 1 : -1;
      setIndex((active + step + matches.length) % matches.length);
    } else if ((e.key === "Enter" || e.key === "Tab") && !e.shiftKey) {
      pick(matches[active]!);
    } else if (e.key === "Escape") {
      setDismissed(true);
    } else {
      return false;
    }
    e.preventDefault();
    return true;
  };

  return { open, matches, active, setActive: setIndex, pick, onKey, trackCaret };
}
