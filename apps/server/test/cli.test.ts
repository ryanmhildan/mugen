import { test } from "node:test";
import assert from "node:assert/strict";
import { terminalLaunch } from "../src/providers/cli.ts";

test("Linux opens the first terminal that is installed", () => {
  const has = (name: string) => name === "gnome-terminal" || name === "xterm";
  assert.deepEqual(terminalLaunch("linux", ["/home/me/.local/bin/claude", "auth", "login"], has), {
    cmd: "gnome-terminal",
    args: ["--", "/home/me/.local/bin/claude", "auth", "login"],
  });
  assert.equal(terminalLaunch("linux", ["claude"], () => false), null);
});

test("macOS runs the command in Terminal, quoted for the shell and AppleScript", () => {
  const launch = terminalLaunch("darwin", ["/Users/me/my bin/codex", "it's"], () => false);
  assert.equal(launch?.cmd, "osascript");
  assert.equal(launch?.args[1], `tell application "Terminal" to do script "'/Users/me/my bin/codex' 'it'\\\\''s'"`);
});
