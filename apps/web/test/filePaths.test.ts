import { test } from "node:test";
import assert from "node:assert/strict";
import { fileIndex, folderPath, gitPathInFolder, linkTarget, mentionedFile } from "../src/app/filePaths.ts";
import { EMPTY_PANEL, openFile, parsePanel, updateTab } from "../src/app/panelTabs.ts";

const WIN = "D:\\IT-Project\\mugen";
const NIX = "/home/me/repo";

test("folderPath takes relative paths, with a line in any of the usual forms", () => {
  assert.deepEqual(folderPath("src/app/a.ts", WIN), { path: "src/app/a.ts" });
  assert.deepEqual(folderPath("./README.md", WIN), { path: "README.md" });
  assert.deepEqual(folderPath("src\\app\\a.ts", WIN), { path: "src/app/a.ts" });
  assert.deepEqual(folderPath("a.ts:12", WIN), { path: "a.ts", line: 12 });
  assert.deepEqual(folderPath("a.ts:12:4", WIN), { path: "a.ts", line: 12 });
  assert.deepEqual(folderPath("a.ts#L7", WIN), { path: "a.ts", line: 7 });
  assert.deepEqual(folderPath("a.ts#L7-L9", WIN), { path: "a.ts", line: 7 });
  assert.deepEqual(folderPath("`a.ts`.", WIN), { path: "a.ts" });
  assert.deepEqual(folderPath("docs/my%20notes.md", WIN), { path: "docs/my notes.md" });
});

test("folderPath makes absolute paths inside the folder relative, in any case on Windows", () => {
  assert.deepEqual(folderPath("D:\\IT-Project\\mugen\\apps\\web\\x.ts", WIN), { path: "apps/web/x.ts" });
  assert.deepEqual(folderPath("d:/it-project/MUGEN/README.md:3", WIN), { path: "README.md", line: 3 });
  assert.deepEqual(folderPath("/D:/IT-Project/mugen/a.ts", WIN), { path: "a.ts" }); // agy
  assert.deepEqual(folderPath("file:///D:/IT-Project/mugen/a.ts", WIN), { path: "a.ts" });
  assert.deepEqual(folderPath("/home/me/repo/src/a.ts", NIX), { path: "src/a.ts" });
  // Case matters off Windows.
  assert.equal(folderPath("/home/me/Repo/src/a.ts", NIX), null);
});

test("folderPath refuses what is outside the folder or not a path", () => {
  assert.equal(folderPath("D:\\IT-Project\\mugen", WIN), null);
  assert.equal(folderPath("D:\\IT-Project\\mugen-other\\a.ts", WIN), null);
  assert.equal(folderPath("C:\\Windows\\win.ini", WIN), null);
  assert.equal(folderPath("/etc/passwd", NIX), null);
  assert.equal(folderPath("../secret.txt", WIN), null);
  assert.equal(folderPath("src/../../x", WIN), null);
  assert.equal(folderPath("~/x", NIX), null);
  assert.equal(folderPath("https://example.com/a.ts", WIN), null);
  assert.equal(folderPath("javascript:alert(1)", WIN), null);
  assert.equal(folderPath("", WIN), null);
});

test("mentionedFile links only files the folder has, and a bare name only when one file has it", () => {
  const index = fileIndex(["README.md", "apps/web/src/App.tsx", "apps/web/src/app/Transcript.tsx", "a/index.ts", "b/index.ts"]);
  assert.deepEqual(mentionedFile("apps/web/src/App.tsx:40", WIN, index), { path: "apps/web/src/App.tsx", line: 40 });
  assert.deepEqual(mentionedFile("readme.md", WIN, index), { path: "README.md" });
  assert.deepEqual(mentionedFile("Transcript.tsx", WIN, index), { path: "apps/web/src/app/Transcript.tsx" });
  assert.deepEqual(mentionedFile("D:\\IT-Project\\mugen\\README.md", WIN, index), { path: "README.md" });
  assert.equal(mentionedFile("index.ts", WIN, index), null); // two of them
  assert.equal(mentionedFile("state.tabs", WIN, index), null);
  assert.equal(mentionedFile("v0.6.0", WIN, index), null);
  assert.equal(mentionedFile("npm run dev", WIN, index), null);
  assert.equal(mentionedFile("src/App.tsx", WIN, index), null); // a path must be the whole path
});

test("linkTarget sends web pages out, local pages to the Browser tab and paths to Files", () => {
  assert.deepEqual(linkTarget("https://github.com/x", WIN), { kind: "web", url: "https://github.com/x" });
  assert.deepEqual(linkTarget("http://localhost:5180/#/design", WIN), { kind: "local", url: "http://localhost:5180/#/design" });
  assert.deepEqual(linkTarget("http://0.0.0.0:3000", WIN), { kind: "local", url: "http://localhost:3000" });
  assert.deepEqual(linkTarget("apps/web/src/App.tsx:42", WIN), { kind: "file", ref: { path: "apps/web/src/App.tsx", line: 42 } });
  assert.equal(linkTarget("javascript:alert(1)", WIN), null);
  assert.equal(linkTarget("#section", WIN), null);
  assert.equal(linkTarget("../outside.md", WIN), null);
  assert.equal(linkTarget(undefined, WIN), null);
});

test("openFile opens the Files tab once and asks it again for each request", () => {
  const first = openFile(EMPTY_PANEL, "README.md", 3);
  assert.equal(first.tabs.length, 1);
  assert.deepEqual(first.tabs[0], { id: "files-1", kind: "files", n: 1, path: "README.md", line: 3, seq: 1 });
  const again = openFile(first, "a.ts");
  assert.equal(again.tabs.length, 1);
  assert.deepEqual(again.tabs[0], { id: "files-1", kind: "files", n: 1, path: "a.ts", seq: 2 });
  // Going back to the tree clears the file, and the state still parses.
  const back = updateTab(again, "files-1", { path: undefined, line: undefined });
  assert.deepEqual(back.tabs[0], { id: "files-1", kind: "files", n: 1, seq: 2 });
  assert.deepEqual(parsePanel(JSON.stringify(first)), first);
  assert.deepEqual(parsePanel(JSON.stringify({ tabs: [{ id: "files-1", kind: "files", n: 1, line: -1 }] })).tabs, []);
});

test("gitPathInFolder maps git's paths from the repository root into the thread's folder", () => {
  assert.equal(gitPathInFolder("apps/web/src/App.tsx", "apps/web/"), "src/App.tsx");
  assert.equal(gitPathInFolder("README.md", ""), "README.md");
  assert.equal(gitPathInFolder("README.md", undefined), "README.md");
  assert.equal(gitPathInFolder("apps/server/index.ts", "apps/web/"), null);
  assert.equal(gitPathInFolder("apps/website/x.ts", "apps/web/"), null);
});
