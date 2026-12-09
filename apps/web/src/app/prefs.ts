import { useEffect, useSyncExternalStore } from "react";
import { DEFAULT_EFFORT, DEFAULT_MODEL, findModel, type Effort, type PermissionMode } from "@mugen/contracts";

// Preferences for this device or browser, kept in localStorage. The server keeps
// what belongs to threads and providers; these only change how Mugen looks and
// behaves here.

export type Theme = "dark" | "light" | "system";
export type Accent = "snow" | "wisteria" | "ocean" | "jade" | "amber" | "rose";
/** Winter: snow accent, falling snow and frost on the chat bar. Night: the same black with wisteria. */
export type Style = "winter" | "night";
export type TextSize = "small" | "default" | "large";

export interface Prefs {
  theme: Theme;
  style: Style;
  accent: Accent;
  textSize: TextSize;
  chatWidth: "normal" | "wide";
  confirmDelete: boolean;
  timeFormat: "relative" | "clock";
  notifyDone: boolean;
  notifyAsk: boolean;
  sendKey: "enter" | "mod-enter";
  defaultModel: string;
  defaultEffort: Effort;
  defaultAccess: PermissionMode;
  diffWrap: boolean;
  diffColors: "green-red" | "blue-orange";
  /** Snow falling onto the chat bar, in the winter style. */
  snowfall: "on" | "off";
  /** Width of the side panel (Review, Files, Terminal, Browser), in pixels. */
  panelWidth: number;
}

export const DEFAULT_PREFS: Prefs = {
  theme: "dark",
  style: "winter",
  accent: "snow",
  textSize: "default",
  chatWidth: "normal",
  confirmDelete: true,
  timeFormat: "relative",
  notifyDone: false,
  notifyAsk: false,
  sendKey: "enter",
  defaultModel: DEFAULT_MODEL,
  defaultEffort: DEFAULT_EFFORT,
  defaultAccess: "acceptEdits",
  diffWrap: false,
  diffColors: "green-red",
  snowfall: "on",
  panelWidth: 520,
};

const KEY = "mugen.prefs";
const PALETTE_KEY = "mugen.palette";

function read(): Prefs {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Prefs>;
    const prefs = { ...DEFAULT_PREFS, ...saved };
    // Wisteria was the default before the night palette; saved defaults move to snow once.
    if (!localStorage.getItem(PALETTE_KEY)) {
      if (prefs.accent === "wisteria") prefs.accent = "snow";
      localStorage.setItem(PALETTE_KEY, "night");
      localStorage.setItem(KEY, JSON.stringify(prefs));
    }
    // A model that no longer exists falls back to the default.
    if (!findModel(prefs.defaultModel)) prefs.defaultModel = DEFAULT_MODEL;
    // Snowfall used to be off, the new-thread screen or everywhere.
    if (prefs.snowfall !== "off") prefs.snowfall = "on";
    return prefs;
  } catch {
    return DEFAULT_PREFS;
  }
}

let current = read();
const listeners = new Set<() => void>();

export function setPrefs(patch: Partial<Prefs>): void {
  current = { ...current, ...patch };
  localStorage.setItem(KEY, JSON.stringify(current));
  for (const l of listeners) l();
}

export function resetPrefs(): void {
  localStorage.removeItem(KEY);
  current = { ...DEFAULT_PREFS };
  for (const l of listeners) l();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export const getPrefs = () => current;

export function usePrefs(): Prefs {
  return useSyncExternalStore(subscribe, getPrefs);
}

/** Puts the appearance preferences on <html>, where tokens.css reads them. */
export function useApplyPrefs(): void {
  const prefs = usePrefs();
  useEffect(() => {
    const root = document.documentElement;
    const media = matchMedia("(prefers-color-scheme: light)");
    const apply = () => {
      root.dataset.theme = prefs.theme === "system" ? (media.matches ? "light" : "dark") : prefs.theme;
    };
    apply();
    root.dataset.accent = prefs.accent;
    root.dataset.style = prefs.style;
    root.dataset.size = prefs.textSize;
    root.dataset.width = prefs.chatWidth;
    root.dataset.diffColors = prefs.diffColors;
    root.dataset.diffWrap = prefs.diffWrap ? "on" : "off";
    if (prefs.theme !== "system") return;
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [prefs]);
}

/** Whether `e` sends the message under the chosen send shortcut. */
export function isSendKey(e: { key: string; shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }, sendKey: Prefs["sendKey"]): boolean {
  if (e.key !== "Enter" || e.shiftKey) return false;
  // With "enter", Ctrl/Cmd+Enter sends too; with "mod-enter", plain Enter is a new line.
  return sendKey === "enter" || e.ctrlKey || e.metaKey;
}
