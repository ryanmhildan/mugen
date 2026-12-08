// Loaded before every test file (`--import ./test/setup.ts`). Modules read
// these folders when they load, so tests never touch the user's own Mugen
// database or Claude Code sessions, and parallel test files don't share one.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.MUGEN_HOME = mkdtempSync(join(tmpdir(), "mugen-home-"));
process.env.CLAUDE_CONFIG_DIR = mkdtempSync(join(tmpdir(), "mugen-claude-"));
