import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInFolder, deleteInFolder, renameInFolder } from "../src/files.ts";
import { NoTrash, WINDOWS_TRASH_SCRIPT, trashCommands } from "../src/trash.ts";

function folder(): string {
  const dir = mkdtempSync(join(tmpdir(), "mugen-manage-"));
  mkdirSync(join(dir, "src"));
  writeFileSync(join(dir, "src", "a.ts"), "a\n");
  mkdirSync(join(dir, ".git"));
  writeFileSync(join(dir, ".git", "HEAD"), "ref\n");
  return dir;
}

test("new files and folders are made with the folders above them", () => {
  const dir = folder();
  assert.equal(createInFolder(dir, "src/new.ts", false), "src/new.ts");
  assert.equal(readFileSync(join(dir, "src", "new.ts"), "utf8"), "");
  assert.equal(createInFolder(dir, "deep\\er/ folder/", true), "deep/er/ folder");
  assert.ok(existsSync(join(dir, "deep", "er", " folder")));
  assert.equal(createInFolder(dir, " ./lib/x.ts ", false), "lib/x.ts");
  // Nothing is overwritten.
  assert.throws(() => createInFolder(dir, "src/a.ts", false), /already exists/);
  assert.equal(readFileSync(join(dir, "src", "a.ts"), "utf8"), "a\n");
});

test("paths outside the folder or in .git are refused", async () => {
  const dir = folder();
  for (const bad of ["../x.ts", "src/../../x.ts", "/x.ts", "C:\\x.ts", "C:x.ts", "", "  ", ".", ".git/config", "src/.GIT/x"]) {
    assert.throws(() => createInFolder(dir, bad, false), /inside the thread's folder|inside \.git/, bad);
  }
  assert.throws(() => renameInFolder(dir, ".git", "git"), /inside \.git/);
  assert.throws(() => renameInFolder(dir, "src/a.ts", "../a.ts"), /inside the thread's folder/);
  await assert.rejects(deleteInFolder(dir, ".", true), /inside the thread's folder/);
  assert.ok(existsSync(join(dir, "src", "a.ts")));
});

test("a link can't lead a new file out of the folder", { skip: process.platform === "win32" }, () => {
  const dir = folder();
  const outside = mkdtempSync(join(tmpdir(), "mugen-outside-"));
  symlinkSync(outside, join(dir, "out"));
  assert.throws(() => createInFolder(dir, "out/x.ts", false), /outside/);
  assert.equal(existsSync(join(outside, "x.ts")), false);
});

test("renames move files and folders without overwriting", () => {
  const dir = folder();
  writeFileSync(join(dir, "src", "b.ts"), "b\n");
  assert.equal(renameInFolder(dir, "src/a.ts", "src/lib/c.ts"), "src/lib/c.ts");
  assert.equal(readFileSync(join(dir, "src", "lib", "c.ts"), "utf8"), "a\n");
  assert.throws(() => renameInFolder(dir, "src/lib/c.ts", "src/b.ts"), /already exists/);
  assert.equal(readFileSync(join(dir, "src", "b.ts"), "utf8"), "b\n");
  assert.throws(() => renameInFolder(dir, "src", "src/inner"), /into itself/);
  assert.equal(renameInFolder(dir, "src", "code"), "code");
  assert.ok(existsSync(join(dir, "code", "lib", "c.ts")));
  assert.throws(() => renameInFolder(dir, "src/b.ts", "x.ts"), /no longer exists/);
  // A change of case alone is a rename, also on a case-insensitive disk.
  assert.equal(renameInFolder(dir, "code/b.ts", "code/B.ts"), "code/B.ts");
  assert.deepEqual(readdirSync(join(dir, "code")).sort(), ["B.ts", "lib"]);
});

test("deletes go to the trash, or for good when asked", async () => {
  const dir = folder();
  const trashed: string[] = [];
  await deleteInFolder(dir, "src/a.ts", false, async (full) => void trashed.push(full));
  assert.equal(trashed.length, 1);
  assert.ok(trashed[0]!.endsWith(join("src", "a.ts")));
  assert.ok(existsSync(join(dir, "src", "a.ts")), "the fake trash leaves it");

  await assert.rejects(
    deleteInFolder(dir, "src", false, async () => {
      throw new NoTrash();
    }),
    NoTrash,
  );
  await deleteInFolder(dir, "src", true);
  assert.equal(existsSync(join(dir, "src")), false);
  await assert.rejects(deleteInFolder(dir, "src", true), /no longer exists/);
});

test("each system gets its own trash", () => {
  const [win] = trashCommands("win32", "C:\\work\\a.ts");
  assert.equal(win!.bin, "powershell.exe");
  // The path travels in MUGEN_TRASH, never in the command line.
  assert.ok(!win!.args.join(" ").includes("a.ts"));
  assert.equal(trashCommands("darwin", "/Users/me/a.ts").at(-1)!.bin, "osascript");
  assert.deepEqual(
    trashCommands("linux", "/home/me/a.ts").map((c) => c.bin),
    ["gio", "kioclient6", "kioclient5", "trash-put"],
  );
  assert.deepEqual(trashCommands("linux", "/home/me/-a.ts")[0]!.args, ["trash", "--", "/home/me/-a.ts"]);
});

// Compiles the Windows trash's C# without calling it.
test("the Windows trash code compiles", { skip: process.platform !== "win32" }, () => {
  const script = WINDOWS_TRASH_SCRIPT.replace(/\[Console\]::Out\.Write\(\[MugenTrash\][\s\S]*$/, "[Console]::Out.Write([MugenTrash].GetMethod('Recycle') -ne $null)");
  const encoded = Buffer.from(script, "utf16le").toString("base64");
  const out = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    timeout: 60_000,
  });
  assert.equal(out.trim(), "True");
});
