import { test } from "node:test";
import assert from "node:assert/strict";
import { lineDiff } from "../src/design/diff.ts";
import { folderName, formatTokens, initials, recentFolders, relativePaths, relativeTime, samePath } from "../src/app/format.ts";
import { pickImages } from "../src/app/images.ts";
import { insertMention, mentionAt, splitPath } from "../src/app/mention.ts";

test("lineDiff marks the lines that stayed, left and arrived", () => {
  assert.deepEqual(lineDiff("one\ntwo\nthree\n", "one\n2\nthree\nfour\n"), [
    { type: "same", text: "one" },
    { type: "del", text: "two" },
    { type: "add", text: "2" },
    { type: "same", text: "three" },
    { type: "add", text: "four" },
  ]);
});

test("a new file is all additions", () => {
  assert.deepEqual(lineDiff(null, "a\nb"), [
    { type: "add", text: "a" },
    { type: "add", text: "b" },
  ]);
});

test("paths inside the project are shown relative to it, in either slash style", () => {
  const cwd = "C:\\Users\\me\\hello-app";
  assert.equal(relativePaths("Read C:\\Users\\me\\hello-app\\src\\a.ts", cwd), "Read src\\a.ts");
  assert.equal(relativePaths("Edit /c:/users/me/hello-app/b.ts", cwd), "Edit b.ts");
  assert.equal(relativePaths("Read D:\\other\\c.ts", cwd), "Read D:\\other\\c.ts");
});

test("folder names, initials and relative times", () => {
  assert.equal(folderName("D:\\IT-Project\\mugen\\"), "mugen");
  assert.equal(initials("hello-app"), "HA");
  assert.equal(initials("mugen"), "MU");
  const now = Date.parse("2026-12-08T12:00:00Z");
  assert.equal(relativeTime("2026-12-08T11:59:30Z", now), "now");
  assert.equal(relativeTime("2026-12-08T11:55:00Z", now), "5m");
  assert.equal(relativeTime("2026-12-08T09:00:00Z", now), "3h");
  assert.equal(relativeTime("2026-12-06T12:00:00Z", now), "2d");
});

test("pickImages keeps images Mugen can send and says why others can't go", () => {
  const file = (name: string, type: string, size = 1000) => ({ name, type, size });
  assert.deepEqual(pickImages([file("a.png", "image/png"), file("b.webp", "image/webp")], 0), {
    accepted: [file("a.png", "image/png"), file("b.webp", "image/webp")],
    note: null,
  });
  const svg = pickImages([file("logo.svg", "image/svg+xml"), file("a.png", "image/png")], 0);
  assert.equal(svg.accepted.length, 1);
  assert.match(svg.note ?? "", /logo\.svg is not a PNG/);
  assert.match(pickImages([file("huge.jpg", "image/jpeg", 6 * 1024 * 1024)], 0).note ?? "", /larger than 5 MB/);
  const full = pickImages([file("a.png", "image/png"), file("b.png", "image/png")], 3);
  assert.equal(full.accepted.length, 1);
  assert.match(full.note ?? "", /at most 4/);
});

test("mentionAt finds the @ word at the caret", () => {
  assert.deepEqual(mentionAt("look at @src/ap", 15), { start: 8, query: "src/ap" });
  assert.deepEqual(mentionAt("@", 1), { start: 0, query: "" });
  assert.deepEqual(mentionAt("line\n@app", 9), { start: 5, query: "app" });
  assert.equal(mentionAt("mail me@example.com", 19), null);
  assert.equal(mentionAt("@a b", 4), null);
  assert.equal(mentionAt("@@x", 3), null);
});

test("insertMention puts the path in place of the word and a space after it", () => {
  assert.deepEqual(insertMention("look at @ap", { start: 8, query: "ap" }, 11, "src/app.ts"), {
    text: "look at @src/app.ts ",
    caret: 20,
  });
  // The caret was inside the word: the rest of it goes too.
  assert.deepEqual(insertMention("@ap.t and more", { start: 0, query: "ap" }, 3, "app.ts"), {
    text: "@app.ts and more",
    caret: 8,
  });
  assert.equal(insertMention("@my", { start: 0, query: "my" }, 3, "My Docs/a.md").text, '@"My Docs/a.md" ');
  assert.deepEqual(splitPath("src/app/a.ts"), { dir: "src/app/", name: "a.ts" });
  assert.deepEqual(splitPath("a.ts"), { dir: "", name: "a.ts" });
});

test("recentFolders puts the last folder first and lists each folder once", () => {
  const t = (cwd: string, updatedAt: string, extra: object = {}) => ({ cwd, updatedAt, ...extra });
  const threads = [
    t("D:\\work\\api", "2026-12-01"),
    t("D:\\Work\\API\\", "2026-12-05"),
    t("C:\\Users\\me\\.mugen\\worktrees\\app-1\\ab12", "2026-12-04", { worktree: { repo: "D:\\work\\app" } }),
    t("D:\\old", "2026-12-06", { archivedAt: "2026-12-07" }),
    t("D:\\work\\site", "2026-12-03"),
  ];
  assert.deepEqual(recentFolders(threads, "D:\\work\\site"), ["D:\\work\\site", "D:\\Work\\API\\", "D:\\work\\app"]);
  assert.deepEqual(recentFolders(threads, null, 2), ["D:\\Work\\API\\", "D:\\work\\app"]);
  assert.equal(samePath("D:\\Work\\API\\", "d:/work/api"), true);
  assert.equal(samePath("", ""), false);
});

test("token counts are short", () => {
  assert.equal(formatTokens(950), "950");
  assert.equal(formatTokens(1000), "1k");
  assert.equal(formatTokens(12_345), "12k");
  assert.equal(formatTokens(8_460), "8.5k");
  assert.equal(formatTokens(1_250_000), "1.3M");
});
