import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { PROVIDERS, agentModelId, modelLabel, type ModelOption, type PermissionMode, type ProviderId, type ProviderStatus } from "@mugen/contracts";
import { DATA_DIR } from "../db.ts";
import type { AcpConnection } from "./acp.ts";
import { acpAdapter, pickMode, probeAcpAgent, sessionModels, sessionModes, setSessionChoice } from "./acp-agent.ts";
import { installCandidates, parseVersion, run } from "./cli.ts";
import { getProviderSettings } from "./settings.ts";
import type { ProviderAdapter } from "./types.ts";

// Agents Mugen knows only through ACP: Kiro, Grok Build and Muse Code. Their
// models and modes are read from what the agent offers when a session opens,
// never written down here, so a new model or mode in the agent shows up by
// itself. Each signs in with its own CLI; Mugen never sees the credentials.

export interface AcpCliAgent {
  id: ProviderId;
  /** The executable's name, looked up in the usual install folders and PATH. */
  cli: string;
  /** The environment variable that can point at the executable. */
  pathEnv: string;
  versionArgs: string[];
  acpArgs: string[];
  /** Auth methods to call `authenticate` with, in order, when `initialize` offers them. */
  authMethods: string[];
  /** Arguments that open the CLI's sign-in in a terminal; [] opens the CLI itself. */
  login: string[];
  /** Arguments that sign out without questions, or null when that happens inside the CLI. */
  logout: string[] | null;
  /** Arguments of the CLI's own updater, or null when it has none Mugen knows of. */
  update: string[] | null;
  /** What to do in the terminal window, after Sign in. */
  loginNotice: string;
  /** Install folders to look in before PATH, which an app started earlier may not have. */
  dirs?: () => string[];
  /** The agent's own config options for an access level, set when the session offers them. */
  options?: (mode: PermissionMode) => Record<string, string>;
  /** Arguments that print the signed-in account as JSON, with an `email`. */
  whoami?: string[];
  /** Tells the agent's request to keep a turn's changes from a tool's own request. */
  keepsChanges?: (toolCall: any) => boolean;
}

export const ACP_CLI_AGENTS: AcpCliAgent[] = [
  {
    id: "kiro",
    cli: "kiro-cli",
    pathEnv: "MUGEN_KIRO_PATH",
    versionArgs: ["--version"],
    // The v3 engine, as editors run it; it signs in with the CLI's own login.
    acpArgs: ["acp", "--agent-engine=v3"],
    authMethods: [],
    login: ["login"],
    logout: ["logout"],
    update: ["update"],
    loginNotice: "Finish signing in to Kiro in the terminal window, then press Refresh.",
    dirs: () => (process.env.LOCALAPPDATA ? [join(process.env.LOCALAPPDATA, "Kiro-Cli")] : []),
    // Autopilot runs tools without asking; only full access keeps it on.
    options: (mode) => ({ autopilot: mode === "bypassPermissions" ? "on" : "off" }),
    whoami: ["whoami", "--format", "json"],
    // After the edits, Kiro asks once more whether to keep them ("Review changes").
    keepsChanges: (call) => typeof call?.toolCallId === "string" && call.toolCallId.startsWith("turn_approval"),
  },
  {
    id: "grok",
    cli: "grok",
    pathEnv: "MUGEN_GROK_PATH",
    versionArgs: ["version"],
    acpArgs: ["agent", "stdio"],
    // The sign-in `grok login` keeps, else XAI_API_KEY from the user's own environment.
    authMethods: ["cached_token", "xai.api_key"],
    login: ["login"],
    logout: ["logout"],
    update: ["update"],
    loginNotice: "Finish signing in to Grok in the terminal window, then press Refresh.",
  },
  {
    id: "muse",
    cli: "muse",
    pathEnv: "MUGEN_MUSE_PATH",
    versionArgs: ["--version"],
    acpArgs: ["acp"],
    authMethods: [],
    // Muse signs in on its first run, or with /login inside it.
    login: [],
    logout: ["logout"],
    update: null,
    loginNotice: "Sign in to Muse Code in the terminal window (type /login if it doesn't ask), then press Refresh.",
  },
];

export const acpCliAgent = (id: ProviderId) => ACP_CLI_AGENTS.find((a) => a.id === id);

const label = (id: ProviderId) => PROVIDERS.find((p) => p.id === id)?.label ?? id;

export async function locateAcpAgent(agent: AcpCliAgent): Promise<{ bin: string; version: string | null } | null> {
  const configured = getProviderSettings(agent.id).binaryPath || process.env[agent.pathEnv];
  for (const bin of configured ? [configured] : installCandidates(agent.cli, agent.dirs?.() ?? [])) {
    const result = await run(bin, agent.versionArgs, 15_000);
    if (result.notFound) continue;
    return { bin, version: parseVersion(result.stdout + result.stderr) };
  }
  return null;
}

/** Calls `authenticate` with the first of the agent's methods that `initialize` offered. */
export async function authenticateWith(agent: AcpCliAgent, conn: AcpConnection, init: any): Promise<void> {
  const offered: string[] = (init?.authMethods ?? []).map((m: any) => String(m?.id));
  const method = agent.authMethods.find((m) => offered.includes(m));
  if (method) await conn.request("authenticate", { methodId: method, _meta: { headless: true } });
}

/** The last session/new answer of each agent: its models and modes, for a resumed session. */
const offers = new Map<ProviderId, any>();

/** The model id of an agent that offers no list: it keeps whichever model it uses. */
const DEFAULT_MODEL = "default";

/** The models a session offered, as Mugen models; one "default" when it offered none. */
export function modelsFromOffer(id: ProviderId, session: any): ModelOption[] {
  // Kiro names its models by their ids (claude-sonnet-4.5): make those readable.
  const models = sessionModels(session).map((m) => ({
    id: `${id}:${m.id}`,
    label: m.name === m.id ? modelLabel(m.id) : m.name,
    provider: id,
    efforts: [],
  }));
  return models.length ? models : [{ id: `${id}:${DEFAULT_MODEL}`, label: `${label(id)} default`, provider: id, efforts: [] }];
}

export function acpCliAdapter(agent: AcpCliAgent): ProviderAdapter {
  return acpAdapter({
    id: agent.id,
    async locate() {
      const found = await locateAcpAgent(agent);
      if (!found) throw new Error(`${label(agent.id)} was not found. Install it, or set its path in Settings → Providers.`);
      return found.bin;
    },
    args: agent.acpArgs,
    authenticate: (conn, init) => authenticateWith(agent, conn, init),
    async configure(conn, sessionId, input, session) {
      if (session) offers.set(agent.id, session);
      const offer = session ?? offers.get(agent.id);
      const modes = sessionModes(offer);
      const current = offer?.modes?.currentModeId;
      const mode = modes.length ? pickMode(modes, input.permissionMode, current) : undefined;
      // Without a plan mode, plan still refuses every permission request.
      if (mode && mode !== current) await setSessionChoice(conn, sessionId, offer, "mode", mode);
      const offered: any[] = Array.isArray(offer?.configOptions) ? offer.configOptions : [];
      for (const [configId, value] of Object.entries(agent.options?.(input.permissionMode) ?? {})) {
        const option = offered.find((o) => o?.id === configId);
        if (option && option.currentValue !== value) {
          await conn.request("session/set_config_option", { sessionId, configId, value });
        }
      }
      const model = agentModelId(input.model);
      const models = sessionModels(offer);
      if (model !== DEFAULT_MODEL && (models.length === 0 || models.some((m) => m.id === model))) {
        await setSessionChoice(conn, sessionId, offer, "model", model);
      }
    },
    // Accept edits: these agents ask before an edit, so edits are allowed and commands refused.
    answers: { plan: false, default: "ask", acceptEdits: "edits", bypassPermissions: true },
    resume: "auto",
    keepsChanges: agent.keepsChanges,
  });
}

/** The account a CLI reports about itself (only its email), or null. */
async function whoami(bin: string, args: string[]): Promise<string | null> {
  const result = await run(bin, args, 15_000);
  try {
    const email = JSON.parse(result.stdout)?.email;
    return typeof email === "string" ? email : null;
  } catch {
    return null;
  }
}

/**
 * Settings → Providers for an ACP agent: its version, then a session opened
 * without a prompt, which says whether it is signed in and which models it offers.
 */
export async function checkAcpAgent(agent: AcpCliAgent): Promise<ProviderStatus & { models: ModelOption[] }> {
  const now = new Date().toISOString();
  const found = await locateAcpAgent(agent);
  if (!found) {
    return {
      installed: false,
      version: null,
      binary: null,
      compatible: false,
      signedIn: null,
      account: null,
      plan: null,
      message: `${label(agent.id)} was not found. Install it, or set its path below.`,
      checkedAt: now,
      models: [],
    };
  }
  const base = { installed: true, version: found.version, binary: found.bin, compatible: true, checkedAt: now };
  // An empty folder of Mugen's own, so the check never opens a session in a project.
  const cwd = join(DATA_DIR, "agent-check");
  mkdirSync(cwd, { recursive: true });
  try {
    const { session } = await probeAcpAgent(found.bin, agent.acpArgs, cwd, {
      authenticate: (conn, init) => authenticateWith(agent, conn, init),
    });
    offers.set(agent.id, session);
    const models = modelsFromOffer(agent.id, session);
    const account = agent.whoami ? await whoami(found.bin, agent.whoami) : null;
    const offered = sessionModels(session).length;
    return {
      ...base,
      signedIn: true,
      account,
      plan: offered ? `${offered} model${offered === 1 ? "" : "s"}` : null,
      message: offered ? null : `${label(agent.id)} offers no models to choose from; it uses its default one.`,
      models,
    };
  } catch (err) {
    const text = err instanceof Error ? err.message : String(err);
    const auth = /auth|log ?in|sign ?in|credential|token/i.test(text);
    return {
      ...base,
      signedIn: auth ? false : null,
      account: null,
      plan: null,
      message: auth ? `Not signed in. Sign in to use ${label(agent.id)}.` : text,
      models: [],
    };
  }
}
