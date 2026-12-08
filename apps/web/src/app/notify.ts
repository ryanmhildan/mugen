import { useEffect, useRef } from "react";
import type { Thread } from "@mugen/contracts";
import { getPrefs } from "./prefs.ts";

/**
 * Desktop notifications (Settings → General): when a turn finishes and when an
 * agent asks for permission. Only while Mugen is in the background, and only
 * after the user allowed notifications.
 */
export function useNotifications(threads: Thread[], onOpen: (threadId: string) => void): void {
  const before = useRef(new Map<string, { running: boolean; asks: Set<string> }>());
  const open = useRef(onOpen);
  open.current = onOpen;

  useEffect(() => {
    const prefs = getPrefs();
    const allowed = typeof Notification !== "undefined" && Notification.permission === "granted";
    const away = document.hidden || !document.hasFocus();
    const seen = before.current;

    for (const t of threads) {
      const last = seen.get(t.id);
      const asks = new Set(t.waiting.map((w) => w.id));
      if (last && allowed && away) {
        if (prefs.notifyDone && last.running && !t.running) {
          show(t, "Finished", () => open.current(t.id));
        }
        const fresh = t.waiting.find((w) => !last.asks.has(w.id));
        if (prefs.notifyAsk && fresh) {
          show(t, `Asks for permission: ${fresh.title}`, () => open.current(t.id));
        }
      }
      seen.set(t.id, { running: t.running, asks });
    }
  }, [threads]);
}

function show(thread: Thread, body: string, onClick: () => void): void {
  const n = new Notification(thread.title, { body, icon: "/favicon.svg", tag: `${thread.id}:${body}` });
  n.onclick = () => {
    window.focus();
    onClick();
    n.close();
  };
}
