import { test } from "node:test";
import assert from "node:assert/strict";
import { appendReplay, defaultShell } from "../src/terminal.ts";

test("defaultShell is PowerShell on Windows and the login shell elsewhere", () => {
  assert.deepEqual(defaultShell("win32", {}), { file: "powershell.exe", args: ["-NoLogo"] });
  assert.deepEqual(defaultShell("linux", { SHELL: "/usr/bin/fish" }), { file: "/usr/bin/fish", args: ["-l"] });
  assert.deepEqual(defaultShell("darwin", {}), { file: "/bin/zsh", args: ["-l"] });
  assert.deepEqual(defaultShell("linux", {}), { file: "/bin/bash", args: ["-l"] });
});

test("appendReplay keeps only the most recent output", () => {
  assert.equal(appendReplay("abc", "def", 10), "abcdef");
  assert.equal(appendReplay("abcdef", "ghij", 6), "efghij");
});
