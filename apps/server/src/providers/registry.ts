import { homedir } from "node:os";
import {
  PROVIDERS,
  setProviderModels,
  type ProviderAction,
  type ProviderId,
  type ProviderInfo,
  type ProviderSettings,
  type ProviderStatus,
  type ServerMessage,
} from "@mugen/contracts";
import { AcpConnection } from "./acp.ts";
import { ACP_CLI_AGENTS, acpCliAgent, checkAcpAgent, type AcpCliAgent } from "./acp-agents.ts";
import { AGY_MIN_VERSION, locateAgy } from "./antigravity.ts";
import { isDesktopCopy, locateCodex, openCodex } from "./codex.ts";
import { installCandidates, openTerminal, parseVersion, run, versionAtLeast } from "./cli.ts";
import { listOpenCodeModels, locateOpenCode, probeOpenCodeEfforts } from "./opencode.ts";
import { getProviderSettings, updateProviderSettings } from "./settings.ts";

// Settings → Providers: what is installed, who is signed in, and the actions
// that hand over to each CLI's own flows. Mugen only reads what the CLIs report
// about themselves; it never reads or stores their credentials.

const now = () => new Date().toISOString();

const empty = (message: string): ProviderStatus => ({
  installed: false,
  version: null,
  binary: null,
  compatible: false,
  signedIn: null,
  account: null,
  plan: null,
  message,
  checkedAt: now(),
});

function claudeBin(): string {
  return getProviderSettings("claude").binaryPath || installCandidates("claude")[0];
}

const PLAN_NAMES: Record<string, string> = {
  free: "Claude Free",
  pro: "Claude Pro Subscription",
  max: "Claude Max Subscription",
  team: "Claude Team",
  enterprise: "Claude Enterprise",
};

async function checkClaude(): Promise<ProviderStatus> {
  const bin = claudeBin();
  const version = await run(bin, ["--version"]);
  if (version.notFound) {
    return empty("Claude Code was not found. Install it, or set its path below.");
  }
  // `auth status` prints JSON, and exits non-zero when signed out.
  const auth = await run(bin, ["auth", "status"]);
  let info: { loggedIn?: boolean; email?: string; subscriptionType?: string; authMethod?: string } = {};
  try {
    info = JSON.parse(auth.stdout);
  } catch {
    // Older versions print text; treat as unknown.
  }
  const signedIn = typeof info.loggedIn === "boolean" ? info.loggedIn : null;
  return {
    installed: true,
    version: parseVersion(version.stdout),
    binary: bin,
    compatible: true,
    signedIn,
    account: info.email ?? null,
    plan: info.subscriptionType
      ? (PLAN_NAMES[info.subscriptionType] ?? info.subscriptionType)
      : info.authMethod === "api-key"
        ? "API key"
        : null,
    message: signedIn === false ? "Not signed in. Sign in to use Claude." : null,
    checkedAt: now(),
  };
}

async function checkAntigravity(): Promise<ProviderStatus> {
  const found = await locateAgy();
  if (!found) return empty("Antigravity CLI (agy) was not found. Install Antigravity, or set its path below.");

  const base = {
    installed: true,
    version: found.version,
    binary: found.bin,
    account: null,
    plan: null,
    checkedAt: now(),
  };
  if (!found.version || !versionAtLeast(found.version, AGY_MIN_VERSION)) {
    return {
      ...base,
      compatible: false,
      signedIn: null,
      message: `Version ${found.version ?? "unknown"} is too old for Mugen. Update to ${AGY_MIN_VERSION} or newer.`,
    };
  }

  // `authenticate` returns at once with the plan when a sign-in exists.
  const conn = new AcpConnection(found.bin, ["acp"], homedir());
  try {
    const signedIn = await Promise.race([
      (async () => {
        await conn.request("initialize", {
          protocolVersion: 1,
          clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
          clientInfo: { name: "mugen", version: "0.1.0" },
        });
        const auth = await conn.request("authenticate", { methodId: "oauth-personal" });
        return { ok: true as const, plan: auth?._meta?.antigravity?.tier?.name as string | undefined };
      })(),
      new Promise<{ ok: false }>((resolve) => setTimeout(() => resolve({ ok: false }), 15_000)),
    ]);
    return {
      ...base,
      compatible: true,
      signedIn: signedIn.ok,
      account: signedIn.ok ? "Google account" : null,
      plan: signedIn.ok ? (signedIn.plan ?? null) : null,
      message: signedIn.ok ? null : "Not signed in. Sign in to use Antigravity.",
    };
  } catch (err) {
    return {
      ...base,
      compatible: true,
      signedIn: false,
      message: err instanceof Error ? err.message : String(err),
    };
  } finally {
    await conn.close();
  }
}

const CODEX_PLANS: Record<string, string> = {
  free: "ChatGPT Free",
  go: "ChatGPT Go",
  plus: "ChatGPT Plus",
  pro: "ChatGPT Pro",
  prolite: "ChatGPT Pro Lite",
  promax: "ChatGPT Pro Max",
  team: "ChatGPT Team",
  business: "ChatGPT Business",
  enterprise: "ChatGPT Enterprise",
  edu: "ChatGPT Edu",
};

async function checkCodex(): Promise<ProviderStatus> {
  const found = await locateCodex();
  if (!found) return empty("Codex CLI was not found. Install Codex, or set its path below.");
  const base = { installed: true, version: found.version, binary: found.bin, compatible: true, checkedAt: now() };
  let conn: AcpConnection | undefined;
  try {
    // account/read reports the sign-in the CLI has, without its token.
    const result = await Promise.race([
      (async () => {
        conn = await openCodex(found.bin, homedir());
        return conn.request("account/read", {});
      })(),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 15_000)),
    ]);
    const account = result?.account;
    if (!account) {
      return { ...base, signedIn: result ? false : null, account: null, plan: null, message: result ? "Not signed in. Sign in to use Codex." : "Codex did not answer in time." };
    }
    const plan =
      account.type === "chatgpt"
        ? (CODEX_PLANS[account.planType] ?? `ChatGPT ${account.planType}`)
        : account.type === "apiKey"
          ? "API key"
          : String(account.type);
    return {
      ...base,
      signedIn: true,
      account: account.email ?? (account.type === "chatgpt" ? "ChatGPT account" : null),
      plan,
      message: null,
    };
  } catch (err) {
    return { ...base, signedIn: false, account: null, plan: null, message: err instanceof Error ? err.message : String(err) };
  } finally {
    await conn?.close();
  }
}

async function checkOpenCode(): Promise<ProviderStatus> {
  const found = await locateOpenCode();
  if (!found) {
    setProviderModels("opencode", []);
    return empty("OpenCode was not found. Install it, or set its path below.");
  }
  // Only the model ids: which providers work, never their keys. Their
  // reasoning levels come from an ACP session, which holds no keys either.
  const listed = await listOpenCodeModels(found.bin);
  const efforts = await probeOpenCodeEfforts(found.bin, found.version, listed.map((m) => m.id));
  const models = listed.map((m) => ({ ...m, efforts: efforts.get(m.id) ?? [] }));
  setProviderModels("opencode", models);
  const vendors = [...new Set(models.map((m) => m.id.slice("opencode:".length).split("/")[0]))];
  return {
    installed: true,
    version: found.version,
    binary: found.bin,
    compatible: true,
    signedIn: models.length > 0,
    account: vendors.length ? vendors.join(", ") : null,
    plan: models.length ? `${models.length} model${models.length === 1 ? "" : "s"}` : null,
    message: models.length ? null : "OpenCode has no models yet. Sign in to a provider, or add one to opencode.json.",
    checkedAt: now(),
    models,
  };
}

function checkAgent(agent: AcpCliAgent): () => Promise<ProviderStatus> {
  return async () => {
    const status = await checkAcpAgent(agent);
    setProviderModels(agent.id, status.models);
    return status;
  };
}

const CHECKS: Record<ProviderId, () => Promise<ProviderStatus>> = {
  claude: checkClaude,
  antigravity: checkAntigravity,
  codex: checkCodex,
  opencode: checkOpenCode,
  ...(Object.fromEntries(ACP_CLI_AGENTS.map((a) => [a.id, checkAgent(a)])) as Record<"kiro" | "grok" | "muse", () => Promise<ProviderStatus>>),
};

export class ProviderRegistry {
  private status = new Map<ProviderId, ProviderStatus>();
  private busy = new Map<ProviderId, ProviderInfo["busy"]>();

  constructor(private broadcast: (msg: ServerMessage) => void) {}

  list(): ProviderInfo[] {
    return PROVIDERS.map((p) => ({
      id: p.id,
      label: p.label,
      settings: getProviderSettings(p.id),
      status: this.status.get(p.id) ?? null,
      busy: this.busy.get(p.id) ?? null,
    }));
  }

  isEnabled(id: ProviderId): boolean {
    return getProviderSettings(id).enabled;
  }

  private publish(): void {
    this.broadcast({ t: "providers", providers: this.list() });
  }

  async refresh(ids: ProviderId[] = PROVIDERS.map((p) => p.id)): Promise<void> {
    await Promise.all(
      ids.map(async (id) => {
        if (this.busy.get(id)) return;
        this.busy.set(id, "checking");
        this.publish();
        try {
          this.status.set(id, await CHECKS[id]());
        } finally {
          this.busy.delete(id);
          this.publish();
        }
      }),
    );
  }

  updateSettings(id: ProviderId, patch: Partial<ProviderSettings>): void {
    const before = getProviderSettings(id);
    const after = updateProviderSettings(id, patch);
    this.publish();
    if (before.binaryPath !== after.binaryPath) void this.refresh([id]);
  }

  async act(id: ProviderId, action: ProviderAction): Promise<void> {
    if (this.busy.get(id)) throw new Error("Wait for the current check to finish.");
    const status = this.status.get(id);
    const bin = status?.binary ?? (id === "claude" ? claudeBin() : null);
    if (!bin) throw new Error("Install the CLI first, or set its path.");

    const agent = acpCliAgent(id);
    if (agent) return this.actAgent(agent, bin, action);

    if (action === "signIn" || action === "signOut") {
      if (id === "codex") {
        if (action === "signIn") {
          // `codex login` opens the ChatGPT sign-in in the browser and stores it for the CLI.
          openTerminal(bin, ["login"]);
          this.notice("Finish signing in to Codex in the browser, then press Refresh.");
          return;
        }
        this.busy.set(id, "signOut");
        this.publish();
        const result = await run(bin, ["logout"]);
        this.busy.delete(id);
        if (!result.ok) throw new Error(`Sign out failed: ${(result.stderr || result.stdout).trim()}`);
        this.notice("Signed out of Codex.");
        await this.refresh([id]);
        return;
      }
      if (id === "claude") {
        if (action === "signIn") {
          openTerminal(bin, ["auth", "login"]);
          this.notice("Finish signing in to Claude in the terminal window, then press Refresh.");
          return;
        }
        this.busy.set(id, "signOut");
        this.publish();
        const result = await run(bin, ["auth", "logout"]);
        this.busy.delete(id);
        if (!result.ok) throw new Error(`Sign out failed: ${(result.stderr || result.stdout).trim()}`);
        this.notice("Signed out of Claude.");
        await this.refresh([id]);
        return;
      }
      if (id === "opencode") {
        // Both ask which provider, inside OpenCode's own prompts.
        openTerminal(bin, ["auth", action === "signIn" ? "login" : "logout"]);
        this.notice(
          action === "signIn"
            ? "Pick a provider and sign in or paste its key in the terminal window, then press Refresh."
            : "Pick the provider to sign out of in the terminal window, then press Refresh.",
        );
        return;
      }
      // agy signs in, switches and signs out inside its own CLI.
      openTerminal(bin, []);
      this.notice(
        action === "signIn"
          ? "Sign in to Antigravity in the terminal window, then press Refresh."
          : "In the Antigravity window, type /logout to sign out or switch account, then press Refresh.",
      );
      return;
    }

    // update: each CLI's own updater.
    if (id === "codex" && isDesktopCopy(bin)) {
      this.notice("This Codex CLI belongs to the Codex app, which keeps it up to date.");
      return;
    }
    this.busy.set(id, "update");
    this.publish();
    const result = await run(bin, [id === "opencode" ? "upgrade" : "update"], 5 * 60_000);
    this.busy.delete(id);
    this.publish();
    if (!result.ok) {
      throw new Error(`Update failed: ${(result.stderr || result.stdout).trim().split("\n").slice(-2).join(" ")}`);
    }
    this.notice(`${PROVIDERS.find((p) => p.id === id)?.label} is up to date.`);
    await this.refresh([id]);
  }

  /** Sign in, sign out and update for the agents that only speak ACP, from their table entry. */
  private async actAgent(agent: AcpCliAgent, bin: string, action: ProviderAction): Promise<void> {
    const name = PROVIDERS.find((p) => p.id === agent.id)?.label ?? agent.id;
    if (action === "signIn" || (action === "signOut" && !agent.logout)) {
      openTerminal(bin, action === "signIn" ? agent.login : []);
      this.notice(action === "signIn" ? agent.loginNotice : `Sign out inside the ${name} window, then press Refresh.`);
      return;
    }
    const args = action === "signOut" ? agent.logout : agent.update;
    if (!args) {
      this.notice(`Update ${name} with its own installer.`);
      return;
    }
    this.busy.set(agent.id, action === "signOut" ? "signOut" : "update");
    this.publish();
    const result = await run(bin, args, 5 * 60_000);
    this.busy.delete(agent.id);
    this.publish();
    if (!result.ok) {
      const verb = action === "signOut" ? "Sign out" : "Update";
      throw new Error(`${verb} failed: ${(result.stderr || result.stdout).trim().split("\n").slice(-2).join(" ")}`);
    }
    this.notice(action === "signOut" ? `Signed out of ${name}.` : `${name} is up to date.`);
    await this.refresh([agent.id]);
  }

  private notice(message: string): void {
    this.broadcast({ t: "notice", message });
  }
}
