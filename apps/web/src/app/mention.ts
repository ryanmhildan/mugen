// @-mentions in the composer: "@src/app" at the caret asks for matching files,
// and picking one puts its path in the message. Every agent reads the path as
// plain text and opens the file itself, so no protocol needs to know about it.

export interface Mention {
  /** Where the @ is. */
  start: number;
  /** What follows the @, up to the caret. */
  query: string;
}

/** Where the files for @-mentions come from: the folder the agent works in. */
export interface MentionSource {
  cwd: string;
  search: (query: string) => void;
  result: { cwd: string; query: string; files: string[] } | null;
}

/** The mention being typed at the caret, if there is one. */
export function mentionAt(text: string, caret: number): Mention | null {
  let start = caret;
  while (start > 0 && !/\s/.test(text[start - 1]!)) start--;
  if (text[start] !== "@") return null;
  const query = text.slice(start + 1, caret);
  // An e-mail address or a second @ is not a mention.
  if (query.includes("@")) return null;
  return { start, query };
}

/** The text with the mention replaced by the path, and where the caret goes. */
export function insertMention(text: string, mention: Mention, caret: number, path: string): { text: string; caret: number } {
  const token = /\s/.test(path) ? `@"${path}"` : `@${path}`;
  // Drop the rest of the word the caret was in, so "@ap|p.ts" doesn't leave "p.ts".
  let end = caret;
  while (end < text.length && !/\s/.test(text[end]!)) end++;
  const after = text.slice(end);
  const spaced = after.startsWith(" ") || after.startsWith("\n") ? after : ` ${after}`;
  const before = text.slice(0, mention.start) + token;
  return { text: before + spaced, caret: before.length + 1 };
}

/** A path split into folder and name, for the list. */
export function splitPath(path: string): { dir: string; name: string } {
  const at = path.lastIndexOf("/");
  return at < 0 ? { dir: "", name: path } : { dir: path.slice(0, at + 1), name: path.slice(at + 1) };
}
