import { effortFor, type PermissionMode } from "@mugen/contracts";
import { join } from "node:path";
import { acpAdapter } from "./acp-agent.ts";
import { installCandidates, parseVersion, run, versionAtLeast } from "./cli.ts";
import { getProviderSettings } from "./settings.ts";
import type { TurnInput } from "./types.ts";

// Antigravity runs through its official ACP server, `agy acp`, which uses the
// Google sign-in the user made in Antigravity. Mugen never sees that token.

/** First release that serves every ACP client, not only allowlisted editors. */
export const AGY_MIN_VERSION = "1.5.1";

/**
 * Finds `agy`: the path set in Settings, then MUGEN_AGY_PATH, then the usual
 * install folders and PATH. Returns the first one that runs, with its version.
 */
export async function locateAgy(): Promise<{ bin: string; version: string | null } | null> {
  const configured = getProviderSettings("antigravity").binaryPath || process.env.MUGEN_AGY_PATH;
  const local = process.env.LOCALAPPDATA ? [join(process.env.LOCALAPPDATA, "agy", "bin")] : [];
  const list = configured ? [configured] : installCandidates("agy", local);
  for (const bin of list) {
    const result = await run(bin, ["--version"], 15_000);
    if (result.notFound) continue;
    return { bin, version: parseVersion(result.stdout + result.stderr) };
  }
  return null;
}

async function requireAgy(): Promise<string> {
  const found = await locateAgy();
  if (!found) {
    throw new Error("Antigravity CLI (agy) was not found. Install Antigravity, or set its path in Settings → Providers.");
  }
  if (!found.version || !versionAtLeast(found.version, AGY_MIN_VERSION)) {
    throw new Error(
      `Antigravity CLI ${found.version ?? "(unknown version)"} is too old for Mugen. Update it in Settings → Providers (needs ${AGY_MIN_VERSION} or newer).`,
    );
  }
  return found.bin;
}
/** Antigravity encodes effort in the model id, e.g. gemini-4-neon-high. */
function modelId(model: string, effort: TurnInput["effort"]): string {
  return `${model}-${effortFor(model, effort)}`;
}

/** Mugen access level → Antigravity mode. */
const MODES: Record<PermissionMode, string> = {
  plan: "plan",
  // agy's default mode asks before edits and commands; Mugen passes the question on.
  default: "default",
  // "auto" approves edits and safe commands itself and asks before
  // irreversible actions, which Mugen refuses: the same contract as Claude's acceptEdits.
  acceptEdits: "auto",
  bypassPermissions: "auto",
};

// Kept here too, where the tests and older imports look for them.
export { acpPrompt, describeAcpTool } from "./acp-agent.ts";

export const antigravityAdapter = acpAdapter({
  id: "antigravity",
  locate: requireAgy,
  args: ["acp"],
  async authenticate(conn, init) {
    if (init?.authMethods?.some((m: { id: string }) => m.id === "oauth-personal")) {
      await conn.request("authenticate", { methodId: "oauth-personal" });
    }
  },
  async configure(conn, sessionId, input) {
    await conn.request("session/set_mode", { sessionId, modeId: MODES[input.permissionMode] });
    await conn.request("session/set_model", { sessionId, modelId: modelId(input.model, input.effort) });
  },
  answers: { plan: false, default: "ask", acceptEdits: false, bypassPermissions: true },
});
