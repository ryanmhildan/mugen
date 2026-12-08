import { test } from "node:test";
import assert from "node:assert/strict";
import { lineDiff } from "../src/design/diff.ts";
import { folderName, initials, relativePaths, relativeTime } from "../src/app/format.ts";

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
