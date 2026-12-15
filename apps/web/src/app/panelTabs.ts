// The side panel's open tabs, one list per thread, like a browser's tab strip:
// Review and Files appear once, terminals and browsers as many times as the
// user adds them, and a diff tab once per file. Saved in localStorage so a reload finds the same tabs (and
// the terminals, which keep running on the server).

export type PanelKind = "review" | "files" | "terminal" | "browser" | "diff";

export interface PanelTab {
  id: string;
  kind: PanelKind;
  /** Terminal 1, Terminal 2, ...; also names the shell on the server. */
  n: number;
  /** A browser tab's address. */
  url?: string;
  /** A browser tab's page title. */
  title?: string;
  /**
   * The file the Files tab shows, relative to the thread's folder. For a diff
   * tab, its file as git lists it (from the repository's root), or relative
   * to the folder when the folder is not in a repository.
   */
  path?: string;
  /** The line to bring into view in that file. */
  line?: number;
  /** Counts requests to show a file, so asking for the same one again still shows it. */
  seq?: number;
  /** Counts requests to search inside files (Ctrl+Shift+F); transient, not saved. */
  find?: number;
}

export interface PanelState {
  tabs: PanelTab[];
  active: string | null;
}

/** Kinds that open once per thread; the others can be added again and again. */
export const SINGLE_KINDS: ReadonlySet<PanelKind> = new Set(["review", "files"]);

export const EMPTY_PANEL: PanelState = { tabs: [], active: null };

export const activeTab = (state: PanelState): PanelTab | undefined => state.tabs.find((t) => t.id === state.active);

/** Adds a tab of `kind` and shows it. Review and Files are shown again instead of added twice. */
export function addTab(state: PanelState, kind: PanelKind, extra: { url?: string } = {}): PanelState {
  if (SINGLE_KINDS.has(kind)) {
    const open = state.tabs.find((t) => t.kind === kind);
    if (open) return { ...state, active: open.id };
  }
  const n = Math.max(0, ...state.tabs.filter((t) => t.kind === kind).map((t) => t.n)) + 1;
  const tab: PanelTab = { id: `${kind}-${n}`, kind, n, ...(extra.url ? { url: extra.url } : {}) };
  return { tabs: [...state.tabs, tab], active: tab.id };
}

/** Shows the first tab of `kind`, or adds one when there is none. */
export function showKind(state: PanelState, kind: PanelKind): PanelState {
  const open = state.tabs.find((t) => t.kind === kind);
  return open ? { ...state, active: open.id } : addTab(state, kind);
}

/** Removes a tab; the one beside it (the next, else the previous) is shown. */
export function closeTab(state: PanelState, id: string): PanelState {
  const at = state.tabs.findIndex((t) => t.id === id);
  if (at < 0) return state;
  const tabs = state.tabs.filter((t) => t.id !== id);
  const active = state.active !== id ? state.active : (tabs[at] ?? tabs[at - 1])?.id ?? null;
  return { tabs, active };
}

/**
 * Moves a tab to just before another one (`beforeId`), or to the end when
 * that is null. The shown tab stays shown; an unknown id changes nothing.
 */
export function moveTab(state: PanelState, id: string, beforeId: string | null): PanelState {
  const tab = state.tabs.find((t) => t.id === id);
  if (!tab || id === beforeId) return state;
  const rest = state.tabs.filter((t) => t.id !== id);
  const at = beforeId === null ? rest.length : rest.findIndex((t) => t.id === beforeId);
  if (at < 0) return state;
  const tabs = [...rest.slice(0, at), tab, ...rest.slice(at)];
  return tabs.every((t, i) => t === state.tabs[i]) ? state : { ...state, tabs };
}

/** Moves a tab one place to the left (-1) or right (+1), as Ctrl+Shift+PageUp/PageDown do in a browser. */
export function shiftTab(state: PanelState, id: string, by: -1 | 1): PanelState {
  const at = state.tabs.findIndex((t) => t.id === id);
  if (at < 0) return state;
  if (by < 0) return at === 0 ? state : moveTab(state, id, state.tabs[at - 1]!.id);
  return at === state.tabs.length - 1 ? state : moveTab(state, id, state.tabs[at + 2]?.id ?? null);
}

/**
 * Where a dragged tab would land, as the tab it would go before (null: the
 * end), from the pointer's x and the strip's tab edges. Undefined when the
 * drop would leave it where it is.
 */
export function dropTarget(state: PanelState, dragged: string, x: number, edges: { id: string; left: number; right: number }[]): string | null | undefined {
  const over = edges.find((e) => x < (e.left + e.right) / 2);
  const before = over ? over.id : null;
  const at = state.tabs.findIndex((t) => t.id === dragged);
  const next = state.tabs[at + 1]?.id ?? null;
  return before === dragged || before === next ? undefined : before;
}

export function updateTab(state: PanelState, id: string, patch: Partial<Pick<PanelTab, "url" | "title" | "path" | "line">>): PanelState {
  return {
    ...state,
    tabs: state.tabs.map((t) => {
      if (t.id !== id) return t;
      const next = { ...t, ...patch };
      // undefined clears a field, so the saved JSON stays tidy.
      for (const key of Object.keys(patch) as (keyof typeof patch)[]) if (patch[key] === undefined) delete next[key];
      return next;
    }),
  };
}

/** Shows a file (and a line in it) in the Files tab, opening the tab when the thread has none. */
export function openFile(state: PanelState, path: string, line?: number): PanelState {
  const shown = showKind(state, "files");
  const id = shown.active!;
  return {
    ...shown,
    tabs: shown.tabs.map((t) => {
      if (t.id !== id) return t;
      const { line: _old, find: _find, ...rest } = t;
      return { ...rest, path, ...(line ? { line } : {}), seq: (t.seq ?? 0) + 1 };
    }),
  };
}

/** Shows the Files tab in "Search inside files" mode, leaving any open file behind. */
export function openSearch(state: PanelState): PanelState {
  const shown = showKind(state, "files");
  const id = shown.active!;
  return {
    ...shown,
    tabs: shown.tabs.map((t) => {
      if (t.id !== id) return t;
      const { path: _path, line: _line, ...rest } = t;
      return { ...rest, find: (t.find ?? 0) + 1 };
    }),
  };
}

/** Clears transient search-focus requests (when closing or saving the panel). */
export function clearFind(state: PanelState): PanelState {
  if (!state.tabs.some((t) => t.find !== undefined)) return state;
  return {
    ...state,
    tabs: state.tabs.map(({ find: _find, ...t }) => t),
  };
}

/** Shows one file's changes in a tab of their own: the one already open for that file, else a new one. */
export function openDiff(state: PanelState, path: string): PanelState {
  const open = state.tabs.find((t) => t.kind === "diff" && t.path === path);
  if (open) return { ...state, active: open.id };
  const n = Math.max(0, ...state.tabs.filter((t) => t.kind === "diff").map((t) => t.n)) + 1;
  const tab: PanelTab = { id: `diff-${n}`, kind: "diff", n, path };
  return { tabs: [...state.tabs, tab], active: tab.id };
}

/** Opens an address: in a browser tab with nothing loaded yet, else in a new one. */
export function openUrl(state: PanelState, url: string): PanelState {
  const blank = state.tabs.find((t) => t.kind === "browser" && !t.url);
  if (blank) return { ...updateTab(state, blank.id, { url }), active: blank.id };
  return addTab(state, "browser", { url });
}

/** The shell on the server behind a terminal tab; all of a thread's start with `thread:<id>:`. */
export const terminalIdFor = (threadId: string, tab: PanelTab) => `thread:${threadId}:${tab.n}`;

export function tabLabel(tab: PanelTab): string {
  switch (tab.kind) {
    case "review":
      return "Review";
    case "files":
      return "Files";
    case "terminal":
      return `Terminal ${tab.n}`;
    case "browser":
      return tab.title || hostOf(tab.url) || "New tab";
    case "diff":
      return tab.path ? tab.path.slice(tab.path.lastIndexOf("/") + 1) : "Diff";
  }
}

function hostOf(url: string | undefined): string {
  if (!url) return "";
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

const KINDS: ReadonlySet<string> = new Set(["review", "files", "terminal", "browser", "diff"]);

/** A saved state, checked: anything malformed is dropped rather than trusted. */
export function parsePanel(raw: string | null): PanelState {
  try {
    const value = JSON.parse(raw ?? "") as Partial<PanelState>;
    const tabs = (Array.isArray(value.tabs) ? value.tabs : [])
      .filter(
        (t): t is PanelTab =>
          !!t &&
          typeof t.id === "string" &&
          KINDS.has(t.kind) &&
          Number.isInteger(t.n) &&
          t.n > 0 &&
          (t.url === undefined || typeof t.url === "string") &&
          (t.path === undefined || typeof t.path === "string") &&
          (t.line === undefined || (Number.isInteger(t.line) && t.line > 0)) &&
          (t.seq === undefined || Number.isInteger(t.seq)) &&
          (t.kind !== "diff" || typeof t.path === "string"),
      )
      .map(({ find: _find, ...t }) => t);
    const active = tabs.some((t) => t.id === value.active) ? (value.active as string) : (tabs[0]?.id ?? null);
    return { tabs, active };
  } catch {
    return EMPTY_PANEL;
  }
}

const storageKey = (threadId: string) => `mugen.panel.${threadId}`;

export function loadPanel(threadId: string): PanelState {
  return parsePanel(localStorage.getItem(storageKey(threadId)));
}

export function savePanel(threadId: string, state: PanelState): void {
  if (state.tabs.length) localStorage.setItem(storageKey(threadId), JSON.stringify(clearFind(state)));
  else localStorage.removeItem(storageKey(threadId));
}
