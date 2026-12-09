// Addresses for the Browser panel: typed ones, and ones a dev server prints in the Terminal.

/** What the user typed as an address: a port alone or a host without a scheme works too. */
export function normalizeUrl(input: string): string | null {
  const text = input.trim();
  if (!text) return null;
  if (/^\d{2,5}([/?#].*)?$/.test(text)) return `http://localhost:${text}`;
  if (/^https?:\/\//i.test(text)) return text;
  if (/^(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)(:\d+)?(\/|$)/i.test(text)) return `http://${text.replace(/^0\.0\.0\.0/, "localhost")}`;
  if (/^[\w-]+(\.[\w-]+)+(:\d+)?(\/|$)/.test(text)) return `https://${text}`;
  return null;
}

/** Local addresses a dev server prints, e.g. http://localhost:5173/. */
const LOCAL_URL = /https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0):\d{2,5}[^\s"'`)\]]*/g;
// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*(\x07|\x1b\\)/g;

/** The local addresses in a chunk of terminal output, without color codes. */
export function localUrls(data: string): string[] {
  return [...new Set((data.replace(ANSI, "").match(LOCAL_URL) ?? []).map((u) => u.replace("0.0.0.0", "localhost").replace(/[.,;:]$/, "")))];
}
