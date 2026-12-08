import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { WINDOWS_DIALOG_SCRIPT, folderDialogCommands } from "../src/folderDialog.ts";

test("each system gets its own folder dialog", () => {
  const [win] = folderDialogCommands("win32", "C:\\work");
  assert.equal(win!.bin, "powershell.exe");
  assert.ok(win!.args.includes("-STA"));
  const [mac] = folderDialogCommands("darwin", "/Users/me/work");
  assert.deepEqual(mac, {
    bin: "osascript",
    args: ["-e", 'POSIX path of (choose folder with prompt "Choose a project folder" default location (POSIX file "/Users/me/work"))'],
  });
  const linux = folderDialogCommands("linux", "/home/me/work/");
  assert.deepEqual(linux.map((c) => c.bin), ["zenity", "kdialog"]);
  assert.ok(linux[0]!.args.includes("--filename=/home/me/work/"));
  assert.deepEqual(folderDialogCommands("linux", undefined)[0]!.args, ["--file-selection", "--directory", "--title=Choose a project folder"]);
});

// Compiles the Windows dialog's C# without showing it, so a typo fails here
// and not on a user's screen.
test("the Windows dialog code compiles", { skip: process.platform !== "win32" }, () => {
  const script = WINDOWS_DIALOG_SCRIPT.replace(/\$picked = [\s\S]*$/, "[Console]::Out.Write([MugenFolderDialog].GetMethod('Pick') -ne $null)");
  const encoded = Buffer.from(script, "utf16le").toString("base64");
  const out = execFileSync("powershell.exe", ["-NoProfile", "-STA", "-NonInteractive", "-EncodedCommand", encoded], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    timeout: 60_000,
  });
  assert.equal(out.trim(), "True");
});
