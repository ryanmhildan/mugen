import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { grepFolder, matchLine, MAX_MATCHES, parseGitGrep, textPattern } from "../src/grep.ts";

/** A folder with the same files in it, as a git repository or not. */
function folder(repo: boolean): string {
  const dir = mkdtempSync(join(tmpdir(), "mugen-grep-"));
  mkdirSync(join(dir, "src"));
  mkdirSync(join(dir, "dist"));
  writeFileSync(join(dir, "src", "a.ts"), "export const Needle = 1;\r\n  // needle again, needle\r\nnothing\r\n");
  writeFileSync(join(dir, "notes.md"), "no match here\n");
  writeFileSync(join(dir, "image.bin"), Buffer.from([0, 1, 2, 110, 101, 101, 100, 108, 101]));
  writeFileSync(join(dir, "dist", "out.js"), "needle in a build folder\n");
  if (repo) {
    const git = (...args: string[]) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" });
    git("init", "-q");
    writeFileSync(join(dir, ".gitignore"), "dist/\n");
    writeFileSync(join(dir, "untracked.txt"), "a NEEDLE nobody added\n");
  }
  return dir;
}

test("plain text is searched literally, with or without case", () => {
  assert.equal(textPattern("a.b(c)", true).test("xa.b(c)"), true);
  assert.equal(textPattern("a.b(c)", true).test("axb(c)"), false);
  assert.ok("FooBar".match(textPattern("foobar", false)));
  assert.equal("FooBar".match(textPattern("foobar", true)), null);
});

test("a matching line drops its indentation and marks every match", () => {
  assert.deepEqual(matchLine("    a needle, a needle", textPattern("needle", true)), {
    text: "a needle, a needle",
    ranges: [
      [2, 8],
      [12, 18],
    ],
  });
  assert.deepEqual(matchLine("nothing", textPattern("needle", true)), { text: "nothing", ranges: [] });
});

test("a long line is cut around its first match", () => {
  const line = `${"x".repeat(500)}needle${"y".repeat(500)}`;
  const { text, ranges } = matchLine(line, textPattern("needle", true));
  assert.ok(text.startsWith("…") && text.endsWith("…"));
  assert.ok(text.length <= 202);
  assert.equal(text.slice(ranges[0][0], ranges[0][1]), "needle");
});

test("git grep output is split into matches, keeping an unfinished record", () => {
  const pattern = textPattern("needle", false);
  const out = "src/a b.ts\x0012\x00  the needle\r\nnotes.md\x003\x00Needle\nsrc/c.ts\x007\x00need";
  const { matches, rest } = parseGitGrep(out, pattern);
  assert.deepEqual(matches, [
    { path: "src/a b.ts", line: 12, text: "the needle", ranges: [[4, 10]] },
    { path: "notes.md", line: 3, text: "Needle", ranges: [[0, 6]] },
  ]);
  assert.equal(rest, "src/c.ts\x007\x00need");
});

test("a repository is searched with git: untracked files in, ignored and binary files out", async () => {
  const dir = folder(true);
  const found = await grepFolder(dir, "needle", false);
  assert.equal(found.truncated, false);
  assert.equal(found.error, undefined);
  assert.deepEqual(
    found.matches.map((m) => [m.path, m.line, m.text]),
    [
      ["src/a.ts", 1, "export const Needle = 1;"],
      ["src/a.ts", 2, "// needle again, needle"],
      ["untracked.txt", 1, "a NEEDLE nobody added"],
    ],
  );
  assert.deepEqual(found.matches[1].ranges, [
    [3, 9],
    [17, 23],
  ]);
  const exact = await grepFolder(dir, "Needle", true);
  assert.deepEqual(
    exact.matches.map((m) => m.path),
    ["src/a.ts"],
  );
  // Run in a subfolder, git names files relative to it.
  const sub = await grepFolder(join(dir, "src"), "needle", false);
  assert.deepEqual([...new Set(sub.matches.map((m) => m.path))], ["a.ts"]);
});

test("a folder without git is read file by file, skipping build folders and binary files", async () => {
  const dir = folder(false);
  const found = await grepFolder(dir, "needle", false);
  assert.deepEqual(
    found.matches.map((m) => [m.path, m.line]),
    [
      ["src/a.ts", 1],
      ["src/a.ts", 2],
    ],
  );
  assert.deepEqual((await grepFolder(dir, "   ", false)).matches, []);
  await assert.rejects(grepFolder(join(dir, "missing"), "needle", false), /not a folder/);
});

test("results stop at the limit and say so", async () => {
  for (const repo of [true, false]) {
    const dir = folder(repo);
    writeFileSync(join(dir, "many.txt"), "hit\n".repeat(MAX_MATCHES + 5));
    const found = await grepFolder(dir, "hit", true);
    assert.equal(found.matches.length, MAX_MATCHES, repo ? "git" : "walk");
    assert.equal(found.truncated, true);
  }
});
