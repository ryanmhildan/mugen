import assert from "node:assert/strict";
import { test } from "node:test";
import { foundSummary, groupMatches, markRanges } from "../src/app/findInFiles.ts";

test("matches are grouped by file in the order they came", () => {
  const m = (path: string, line: number) => ({ path, line, text: "x", ranges: [] as [number, number][] });
  const groups = groupMatches([m("b.ts", 1), m("b.ts", 9), m("a.ts", 2)]);
  assert.deepEqual(
    groups.map((g) => [g.path, g.matches.map((x) => x.line)]),
    [
      ["b.ts", [1, 9]],
      ["a.ts", [2]],
    ],
  );
});

test("found text is marked, and bad ranges are skipped", () => {
  assert.deepEqual(markRanges("a needle, a needle", [[2, 8], [12, 18]]), [
    { text: "a ", mark: false },
    { text: "needle", mark: true },
    { text: ", a ", mark: false },
    { text: "needle", mark: true },
  ]);
  assert.deepEqual(markRanges("abc", []), [{ text: "abc", mark: false }]);
  // Overlapping, empty and out-of-range ranges leave the text whole.
  assert.deepEqual(markRanges("abcdef", [[0, 3], [2, 4], [5, 5], [4, 99]]), [
    { text: "abc", mark: true },
    { text: "def", mark: false },
  ]);
});

test("the summary counts lines and files", () => {
  assert.equal(foundSummary(1, 1, false), "1 line in 1 file");
  assert.equal(foundSummary(3, 2, false), "3 lines in 2 files");
  assert.equal(foundSummary(500, 40, true), "500+ lines in 40 files");
});
