import { execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

export interface RunResult {
  ok: boolean;
  stdout: string;
  stderr: string;
  /** Set when the program could not be started at all. */
  notFound: boolean;
}

/** Runs a CLI and collects its output. Never throws. */
export function run(bin: string, args: string[], timeoutMs = 20_000): Promise<RunResult> {
  return new Promise((resolve) => {
    execFile(
      bin,
      args,
      { timeout: timeoutMs, windowsHide: true, maxBuffer: 4 * 1024 * 1024, env: childEnv() },
      (error, stdout, stderr) => {
        const code = (error as NodeJS.ErrnoException | null)?.code;
        resolve({
          ok: !error,
          stdout: String(stdout),
          stderr: String(stderr),
          notFound: code === "ENOENT",
        });
      },
    );
  });
}

/** The environment for provider CLIs, without markers of a surrounding Claude Code session. */
export function childEnv(): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...process.env };
  delete env.CLAUDECODE;
  delete env.CLAUDE_CODE_ENTRYPOINT;
  // Set for the desktop app's own server; other Electron apps (VS Code's `code`) break with it.
  delete env.ELECTRON_RUN_AS_NODE;
  return env;
}

export const parseVersion = (text: string) => text.match(/(\d+)\.(\d+)\.(\d+)/)?.[0] ?? null;

export function versionAtLeast(version: string, min: string): boolean {
  const a = version.split(".").map(Number);
  const b = min.split(".").map(Number);
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return true;
}

/** Usual install locations for a CLI, then its bare name for a PATH lookup. */
export function installCandidates(name: string, extraDirs: string[] = []): string[] {
  const exe = process.platform === "win32" ? `${name}.exe` : name;
  const home = process.env.HOME ?? process.env.USERPROFILE ?? "";
  const dirs = [...extraDirs, join(home, ".local", "bin")];
  return [...dirs.map((d) => join(d, exe)).filter((p) => existsSync(p)), name];
}

/**
 * Opens a new terminal window running the command, for a CLI's own interactive
 * flows such as signing in. Mugen never sees what the user types there.
 */
export function openTerminal(bin: string, args: string[]): void {
  if (process.platform !== "win32") {
    throw new Error(`Open a terminal and run: ${[bin, ...args].join(" ")}`);
  }
  const command = [`"${bin}"`, ...args].join(" ");
  const child = spawn("cmd.exe", ["/d", "/s", "/c", `start "Mugen" cmd /k "${command}"`], {
    detached: true,
    stdio: "ignore",
    windowsVerbatimArguments: true,
    env: childEnv(),
  });
  child.unref();
}
