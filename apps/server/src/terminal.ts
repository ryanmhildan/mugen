import { statSync } from "node:fs";
import type { ServerMessage } from "@mugen/contracts";
import { childEnv } from "./providers/cli.ts";

// The Terminal panel: the user's own shell in a thread's folder, through a
// pseudo-terminal (node-pty). A shell outlives the page that started it (a
// dev server keeps running while the user looks at another thread): pages
// join it, get its recent output replayed, and only terminal.close, the
// shell's own exit or the thread's deletion end it.

type Pty = import("node-pty").IPty;
type Send = (msg: ServerMessage) => void;

/** The shell the panel opens: PowerShell on Windows, the user's login shell elsewhere. */
export function defaultShell(platform = process.platform, env = process.env): { file: string; args: string[] } {
  if (platform === "win32") return { file: "powershell.exe", args: ["-NoLogo"] };
  return { file: env.SHELL || (platform === "darwin" ? "/bin/zsh" : "/bin/bash"), args: ["-l"] };
}

/** How much recent output a shell keeps for pages that join it later. */
export const REPLAY_CHARS = 256_000;
const MAX_SHELLS = 12;

/** Appends output to a replay buffer, dropping the oldest part past the limit. */
export function appendReplay(buffer: string, data: string, limit = REPLAY_CHARS): string {
  const next = buffer + data;
  return next.length > limit ? next.slice(next.length - limit) : next;
}

let ptyModule: Promise<typeof import("node-pty")> | undefined;
/** node-pty is native: loaded on first use, so a build without it still runs everything else. */
const loadPty = () => (ptyModule ??= import("node-pty"));

interface Shell {
  pty: Pty;
  replay: string;
  /** The pages showing this shell. */
  viewers: Set<Send>;
}

export class TerminalHub {
  private shells = new Map<string, Shell>();
  private starting = new Map<string, Promise<void>>();

  async open(viewer: Send, msg: { terminalId: string; attachId: string; cwd: string; cols: number; rows: number }): Promise<void> {
    const { terminalId } = msg;
    await this.starting.get(terminalId);
    const running = this.shells.get(terminalId);
    if (running) {
      running.viewers.add(viewer);
      viewer({ t: "terminal.output", terminalId, data: running.replay, replayFor: msg.attachId });
      this.resize(terminalId, msg.cols, msg.rows);
      return;
    }
    const start = this.start(viewer, msg);
    this.starting.set(terminalId, start);
    try {
      await start;
    } finally {
      this.starting.delete(terminalId);
    }
  }

  private async start(viewer: Send, msg: { terminalId: string; cwd: string; cols: number; rows: number }): Promise<void> {
    const { terminalId } = msg;
    try {
      if (this.shells.size >= MAX_SHELLS) throw new Error(`At most ${MAX_SHELLS} terminals can run at once. Close one first.`);
      if (!statSync(msg.cwd, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`${msg.cwd} is not a folder.`);
      const pty = await loadPty();
      const shell = defaultShell();
      const proc = pty.spawn(shell.file, shell.args, {
        name: "xterm-256color",
        cols: clamp(msg.cols, 20, 500),
        rows: clamp(msg.rows, 5, 200),
        cwd: msg.cwd,
        env: { ...(childEnv() as Record<string, string>), TERM: "xterm-256color", COLORTERM: "truecolor" },
        // Windows: the conpty.dll node-pty ships. Without it kill() forks a
        // helper and reads its first IPC message, which under `node --watch`
        // is a watch message, so the server crashed when a tab was closed.
        // With it, closing the console also ends what the shell started.
        ...(process.platform === "win32" ? { useConptyDll: true } : {}),
      });
      const entry: Shell = { pty: proc, replay: "", viewers: new Set([viewer]) };
      this.shells.set(terminalId, entry);
      proc.onData((data) => {
        entry.replay = appendReplay(entry.replay, data);
        for (const v of entry.viewers) v({ t: "terminal.output", terminalId, data });
      });
      proc.onExit(({ exitCode }) => {
        if (this.shells.get(terminalId) === entry) this.shells.delete(terminalId);
        for (const v of entry.viewers) v({ t: "terminal.exit", terminalId, code: exitCode });
      });
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      const missing = /node-pty|Cannot find module|\.node\b/i.test(reason);
      viewer({
        t: "terminal.exit",
        terminalId,
        code: null,
        error: missing ? "The terminal is not available in this build of Mugen." : reason,
      });
    }
  }

  input(terminalId: string, data: string): void {
    this.shells.get(terminalId)?.pty.write(data);
  }

  resize(terminalId: string, cols: number, rows: number): void {
    try {
      this.shells.get(terminalId)?.pty.resize(clamp(cols, 20, 500), clamp(rows, 5, 200));
    } catch {
      // The shell may have just exited.
    }
  }

  /** Ends a shell; its pages hear terminal.exit. */
  close(terminalId: string): void {
    try {
      this.shells.get(terminalId)?.pty.kill();
    } catch {
      // Already gone.
    }
  }

  /** Ends every shell whose id starts with `prefix` (a thread's, when it is deleted). */
  closeWhere(prefix: string): void {
    for (const id of [...this.shells.keys()]) if (id.startsWith(prefix)) this.close(id);
  }

  /** A page went away: its shells keep running for the next page. */
  detach(viewer: Send): void {
    for (const shell of this.shells.values()) shell.viewers.delete(viewer);
  }

  closeAll(): void {
    for (const id of [...this.shells.keys()]) this.close(id);
  }
}

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(Number(n) || min)));
