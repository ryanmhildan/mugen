export type DiffLine = { type: "same" | "add" | "del"; text: string };

/**
 * Line diff by longest common subsequence. Meant for the small edits agents
 * make; very large inputs fall back to "all removed, all added".
 */
export function lineDiff(oldText: string | null, newText: string): DiffLine[] {
  const split = (t: string) => (t.endsWith("\n") ? t.slice(0, -1) : t).split("\n");
  const b = split(newText);
  if (oldText === null || oldText === "") return b.map((text) => ({ type: "add", text }));
  const a = split(oldText);
  if (a.length * b.length > 4_000_000) {
    return [...a.map((text) => ({ type: "del" as const, text })), ...b.map((text) => ({ type: "add" as const, text }))];
  }
  // lcs[i][j] = common length of a[i..] and b[j..]
  const lcs = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      out.push({ type: "same", text: a[i] });
      i++;
      j++;
    } else if (lcs[i + 1][j] >= lcs[i][j + 1]) {
      out.push({ type: "del", text: a[i++] });
    } else {
      out.push({ type: "add", text: b[j++] });
    }
  }
  while (i < a.length) out.push({ type: "del", text: a[i++] });
  while (j < b.length) out.push({ type: "add", text: b[j++] });
  return out;
}
