import { useEffect, useState, type KeyboardEvent, type RefObject } from "react";
import { insertMention, mentionAt, type MentionSource } from "./mention.ts";

/**
 * The @-mention menu of a composer: what is being typed, the matching files,
 * the highlighted one, and the keys that move through them.
 */
export function useMentions(
  source: MentionSource | undefined,
  draft: string,
  onDraft: (text: string) => void,
  area: RefObject<HTMLTextAreaElement | null>,
) {
  const [caret, setCaret] = useState(0);
  const [index, setIndex] = useState(0);
  // Escape closes the menu for the mention at this position until the caret leaves it.
  const [dismissed, setDismissed] = useState<number | null>(null);

  const found = source ? mentionAt(draft, Math.min(caret, draft.length)) : null;
  const mention = found && found.start !== dismissed ? found : null;
  const query = mention?.query ?? null;

  useEffect(() => {
    if (found?.start !== dismissed) setDismissed(null);
  }, [found?.start, dismissed]);

  useEffect(() => {
    setIndex(0);
    if (query === null || !source) return;
    const timer = setTimeout(() => source.search(query), 80);
    return () => clearTimeout(timer);
    // The search function changes every render; the query and folder decide.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, source?.cwd]);

  // The last answer for this folder, even for a shorter query, so the list
  // doesn't flicker while the next answer is on its way.
  const result = source?.result;
  const files = mention && result && result.cwd === source?.cwd ? result.files : [];
  const open = mention !== null && files.length > 0;
  const active = Math.min(index, Math.max(files.length - 1, 0));

  const trackCaret = () => setCaret(area.current?.selectionStart ?? 0);

  const pick = (path: string) => {
    if (!mention) return;
    const next = insertMention(draft, mention, caret, path);
    onDraft(next.text);
    setCaret(next.caret);
    requestAnimationFrame(() => {
      const el = area.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(next.caret, next.caret);
    });
  };

  /** Handles the keys of an open menu. True when the key was used. */
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (!open || e.nativeEvent.isComposing) return false;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const step = e.key === "ArrowDown" ? 1 : -1;
      setIndex((active + step + files.length) % files.length);
    } else if ((e.key === "Enter" || e.key === "Tab") && !e.shiftKey) {
      pick(files[active]!);
    } else if (e.key === "Escape") {
      setDismissed(mention.start);
    } else {
      return false;
    }
    e.preventDefault();
    return true;
  };

  return { open, files, active, setActive: setIndex, pick, onKey, trackCaret, query };
}
