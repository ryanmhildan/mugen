import { agentModelId, modelLabel, type ModelOption, type PermissionMode } from "@mugen/contracts";
import { join } from "node:path";
import { acpAdapter } from "./acp-agent.ts";
import { installCandidates, parseVersion, run } from "./cli.ts";
import { getProviderSettings } from "./settings.ts";

// OpenCode runs through its own ACP server, `opencode acp`. It uses the
// providers the user set up with `opencode auth login` or in opencode.json
// (subscriptions, API keys, OpenAI-compatible endpoints); Mugen never reads
// those credentials and only asks OpenCode for the model ids it offers.

/**
 * Finds `opencode`: the path set in Settings, then MUGEN_OPENCODE_PATH, then the
 * npm package's own binary (the npm shim is a .cmd that can't be spawned
 * directly), the install script's folder and PATH.
 */
export async function locateOpenCode(): Promise<{ bin: string; version: string | null } | null> {
  const configured = getProviderSettings("opencode").binaryPath || process.env.MUGEN_OPENCODE_PATH;
  const home = process.env.HOME ?? process.env.USERPROFILE ?? "";
  const npm = process.env.APPDATA ? [join(process.env.APPDATA, "npm", "node_modules", "opencode-ai", "bin")] : [];
  const list = configured ? [configured] : installCandidates("opencode", [...npm, join(home, ".opencode", "bin")]);
  for (const bin of list) {
    const result = await run(bin, ["--version"], 15_000);
    if (result.notFound) continue;
    return { bin, version: parseVersion(result.stdout + result.stderr) };
  }
  return null;
}

async function requireOpenCode(): Promise<string> {
  const found = await locateOpenCode();
  if (!found) throw new Error("OpenCode was not found. Install it, or set its path in Settings → Providers.");
  return found.bin;
}

/** The models OpenCode offers with the user's providers, from `opencode models` (ids only). */
export function parseOpenCodeModels(stdout: string): ModelOption[] {
  return stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => /^[\w.@-]+\/\S+$/.test(l))
    .map((id) => ({ id: `opencode:${id}`, label: modelLabel(id), provider: "opencode" as const, efforts: [] }));
}

export async function listOpenCodeModels(bin: string): Promise<ModelOption[]> {
  const result = await run(bin, ["models"], 30_000);
  return result.ok ? parseOpenCodeModels(result.stdout) : [];
}

type Rule = "ask" | "allow" | "deny";

/**
 * Mugen access level → OpenCode's own permission rules for this run, given as
 * inline config. The same rules go on the build agent, whose own rules would
 * otherwise win over the global ones.
 */
export function openCodePermissions(mode: PermissionMode): Record<string, Rule> {
  switch (mode) {
    case "plan":
      return { edit: "deny", bash: "deny", webfetch: "allow" };
    case "default":
      return { edit: "ask", bash: "ask", webfetch: "ask" };
    case "acceptEdits":
      // Commands ask, and Mugen refuses them: the same contract as Claude's acceptEdits.
      return { edit: "allow", bash: "ask", webfetch: "allow" };
    case "bypassPermissions":
      return { edit: "allow", bash: "allow", webfetch: "allow" };
  }
}

export function openCodeConfig(mode: PermissionMode): string {
  const permission = openCodePermissions(mode);
  return JSON.stringify({ permission, agent: { build: { permission }, plan: { permission } } });
}

export const opencodeAdapter = acpAdapter({
  id: "opencode",
  locate: requireOpenCode,
  args: ["acp"],
  env: (input) => ({ OPENCODE_CONFIG_CONTENT: openCodeConfig(input.permissionMode) }),
  async configure(conn, sessionId, input) {
    const set = (configId: string, value: string) => conn.request("session/set_config_option", { sessionId, configId, value });
    await set("mode", input.permissionMode === "plan" ? "plan" : "build");
    await set("model", agentModelId(input.model));
  },
  answers: { plan: false, default: "ask", acceptEdits: false, bypassPermissions: true },
});
