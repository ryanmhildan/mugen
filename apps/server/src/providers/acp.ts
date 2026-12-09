import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";
import { childEnv } from "./cli.ts";

// A minimal JSON-RPC 2.0 connection, one message per line, over an agent's
// stdin and stdout. Used for ACP (https://agentclientprotocol.com) and for
// Codex's app-server, which speaks the same framing.

type Id = number | string;
type Json = Record<string, unknown>;

interface RpcError {
  code: number;
  message: string;
  data?: unknown;
}

export class AcpError extends Error {
  constructor(
    message: string,
    readonly code?: number,
  ) {
    super(message);
  }
}

export class AcpConnection {
  private child: ChildProcessWithoutNullStreams;
  private nextId = 1;
  private pending = new Map<Id, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  private stderr = "";
  private closed: Promise<void>;
  /** Settles when the agent process has exited, for whatever reason. */
  get exited(): Promise<void> {
    return this.closed;
  }

  /** Called for each notification from the agent, such as `session/update`. */
  onNotification: (method: string, params: any) => void = () => {};
  /** Answers a request from the agent. Unhandled methods get "method not found". */
  onRequest: (method: string, params: any) => Promise<unknown> = async (method) => {
    throw new AcpError(`Method not supported: ${method}`, -32601);
  };

  constructor(command: string, args: string[], cwd: string, env: Record<string, string> = {}) {
    this.child = spawn(command, args, { cwd, stdio: ["pipe", "pipe", "pipe"], windowsHide: true, env: { ...childEnv(), ...env } });
    this.child.stderr.setEncoding("utf8");
    this.child.stderr.on("data", (chunk: string) => {
      this.stderr = (this.stderr + chunk).slice(-4000);
    });
    createInterface({ input: this.child.stdout }).on("line", (line) => this.receive(line));

    this.closed = new Promise((resolve) => {
      const fail = (reason: string) => {
        const error = new AcpError(`${reason}${this.stderr ? `: ${this.stderr.trim().split("\n").at(-1)}` : ""}`);
        for (const p of this.pending.values()) p.reject(error);
        this.pending.clear();
        resolve();
      };
      this.child.on("error", (err) => fail(`Could not start the agent (${err.message})`));
      this.child.on("exit", (code) => fail(`The agent exited (code ${code})`));
    });
  }

  request<T = any>(method: string, params: Json): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.write({ jsonrpc: "2.0", id, method, params });
    });
  }

  notify(method: string, params: Json): void {
    this.write({ jsonrpc: "2.0", method, params });
  }

  async close(): Promise<void> {
    if (this.child.exitCode === null) this.child.kill();
    await this.closed;
  }

  private write(msg: Json): void {
    if (this.child.stdin.writable) this.child.stdin.write(`${JSON.stringify(msg)}\n`);
  }

  private receive(line: string): void {
    let msg: { id?: Id; method?: string; params?: unknown; result?: unknown; error?: RpcError };
    try {
      msg = JSON.parse(line);
    } catch {
      return; // Not protocol output.
    }

    if (msg.method && msg.id != null) {
      const id = msg.id;
      this.onRequest(msg.method, msg.params).then(
        (result) => this.write({ jsonrpc: "2.0", id, result: result ?? null }),
        (err: unknown) =>
          this.write({
            jsonrpc: "2.0",
            id,
            error: {
              code: err instanceof AcpError && err.code ? err.code : -32603,
              message: err instanceof Error ? err.message : String(err),
            },
          }),
      );
    } else if (msg.method) {
      this.onNotification(msg.method, msg.params);
    } else if (msg.id != null) {
      const waiter = this.pending.get(msg.id);
      if (!waiter) return;
      this.pending.delete(msg.id);
      if (msg.error) waiter.reject(new AcpError(msg.error.message, msg.error.code));
      else waiter.resolve(msg.result);
    }
  }
}
