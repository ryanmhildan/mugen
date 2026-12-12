import {
  agentModelId,
  closestEffort,
  effortsAmong,
  modelLabel,
  type Effort,
  type ModelOption,
  type PermissionMode,
} from "@mugen/contracts";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DATA_DIR } from "../db.ts";
import { AcpConnection } from "./acp.ts";
import { ACP_CLIENT, acpAdapter } from "./acp-agent.ts";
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

// Reasoning: OpenCode calls its levels variants (`opencode run --variant`).
// They differ per model and come only from the model's own definition, so
// after `session/set_config_option` sets a model, the answer carries an
// option of category `thought_level` (id `effort`) when the model has any:
// e.g. low, high, max and default. Mugen offers the ones that are also its
// own levels; "default", "minimal", "none" and custom names are left out.

/** The reasoning option in a session's config options, when the model has one. */
export function thoughtOption(configOptions: unknown): { id: string; currentValue?: unknown; values: unknown[] } | null {
  if (!Array.isArray(configOptions)) return null;
  const option = configOptions.find((o) => o?.category === "thought_level") ?? configOptions.find((o) => o?.id === "effort");
  if (!option || typeof option.id !== "string") return null;
  const values = (Array.isArray(option.options) ? option.options : []).flatMap((o: any) =>
    Array.isArray(o?.options) ? o.options.map((x: any) => x?.value) : [o?.value],
  );
  return { id: option.id, currentValue: option.currentValue, values };
}

/** The variant to use for an effort: the closest level the model has, or null when it has none of Mugen's. */
export function variantFor(configOptions: unknown, effort: Effort): { id: string; value: Effort } | null {
  const option = thoughtOption(configOptions);
  const efforts = option ? effortsAmong(option.values) : [];
  return option && efforts.length ? { id: option.id, value: closestEffort(efforts, effort) } : null;
}

/** Efforts already probed, by OpenCode version and model id. */
const probed = new Map<string, Effort[]>();

/**
 * Asks OpenCode which reasoning levels each model has: one session in
 * Mugen's own empty folder, no prompt, each model set in turn. Models not
 * reached in time keep no efforts. OpenCode's own recent-model list is not
 * changed by this.
 */
export async function probeOpenCodeEfforts(bin: string, version: string | null, ids: string[], timeoutMs = 20_000): Promise<Map<string, Effort[]>> {
  const key = (id: string) => `${version}|${id}`;
  const todo = ids.filter((id) => !probed.has(key(id))).slice(0, 300);
  if (todo.length) {
    const cwd = join(DATA_DIR, "agent-check");
    mkdirSync(cwd, { recursive: true });
    const conn = new AcpConnection(bin, ["acp"], cwd, { OPENCODE_CONFIG_CONTENT: openCodeConfig("plan") });
    const deadline = Date.now() + timeoutMs;
    const timer = setTimeout(() => void conn.close(), timeoutMs);
    try {
      const init = await conn.request("initialize", ACP_CLIENT);
      const { sessionId } = await conn.request("session/new", { cwd, mcpServers: [] });
      for (const id of todo) {
        if (Date.now() > deadline) break;
        const answer = await conn.request("session/set_config_option", { sessionId, configId: "model", value: agentModelId(id) }).catch(() => null);
        if (!answer) continue;
        const option = thoughtOption(answer.configOptions);
        probed.set(key(id), option ? effortsAmong(option.values) : []);
      }
      if (init?.agentCapabilities?.sessionCapabilities?.close) await conn.request("session/close", { sessionId }).catch(() => undefined);
    } catch {
      // OpenCode not answering only costs the reasoning picker.
    } finally {
      clearTimeout(timer);
      await conn.close();
    }
  }
  return new Map(ids.map((id) => [id, probed.get(key(id)) ?? []]));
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
    const answer = await set("model", agentModelId(input.model));
    // The model's own reasoning levels arrive with the answer; set the closest one each turn.
    const variant = variantFor(answer?.configOptions, input.effort);
    if (variant) await set(variant.id, variant.value);
  },
  answers: { plan: false, default: "ask", acceptEdits: false, bypassPermissions: true },
});
