import { test } from "node:test";
import assert from "node:assert/strict";
import { dropCommand, insertCommand, rankCommands, slashAt, type SlashCommand } from "../src/app/slash.ts";

test("the / menu opens only for the first word of the message", () => {
  assert.equal(slashAt("/", 1), "");
  assert.equal(slashAt("/rev", 4), "rev");
  assert.equal(slashAt("/rev", 2), "r");
  assert.equal(slashAt("/review the diff", 16), null);
  assert.equal(slashAt("see /review", 11), null);
  assert.equal(slashAt("/rev", 0), null);
});

const commands: SlashCommand[] = [
  { name: "plan", description: "", tag: "Mugen" },
  { name: "full", description: "", tag: "Mugen" },
  { name: "git:sync", description: "", tag: "Project" },
  { name: "review", description: "", tag: "Project" },
  { name: "preview", description: "", tag: "User" },
];

test("a name that starts with the query comes first, then a part, then letters in order", () => {
  const names = (q: string) => rankCommands(commands, q).map((c) => c.name);
  assert.deepEqual(names(""), ["plan", "full", "git:sync", "review", "preview"]);
  assert.deepEqual(names("rev"), ["review", "preview"]);
  assert.deepEqual(names("sync"), ["git:sync"]);
  assert.deepEqual(names("pl"), ["plan"]);
  assert.deepEqual(names("gs"), ["git:sync"]);
  assert.deepEqual(names("zzz"), []);
});

test("picking a command replaces the first word and keeps the rest", () => {
  assert.deepEqual(insertCommand("/re", "review"), { text: "/review ", caret: 8 });
  assert.deepEqual(insertCommand("/re the auth code", "review"), { text: "/review the auth code", caret: 8 });
  assert.equal(dropCommand("/plan"), "");
  assert.equal(dropCommand("/plan  then do this"), "then do this");
});
