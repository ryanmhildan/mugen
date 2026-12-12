import { createServer } from "node:http";
import { WebSocketServer, WebSocket } from "ws";
import { MUGEN_VERSION, type ClientMessage, type GitStatus, type ServerMessage, type Thread } from "@mugen/contracts";
import { DATA_DIR, worktreeRepos } from "./db.ts";
import { Orchestrator } from "./orchestrator.ts";
import { ProviderRegistry } from "./providers/registry.ts";
import { gitCommit, gitFileDiff, gitStatus } from "./git.ts";
import { serveStatic } from "./static.ts";
import { serveAttachment } from "./attachments.ts";
import { createInFolder, deleteInFolder, folderFiles, forgetFiles, rankFiles, readFolderFile, renameInFolder, writeFolderFile } from "./files.ts";
import { grepFolder } from "./grep.ts";
import { NoTrash } from "./trash.ts";
import { TerminalHub } from "./terminal.ts";
import { agentCommands } from "./commands.ts";
import { chooseFolderNative } from "./folderDialog.ts";
import { discardWorktree, listWorktrees, mergeWorktree, repoInfo, unmergedCount } from "./worktree.ts";

const PORT = Number(process.env.MUGEN_PORT ?? 4870);
// Local only for now. Remote access needs authentication first.
const HOST = "127.0.0.1";

// The desktop app sets MUGEN_WEB_DIR to the built web app; in dev, Vite serves it.
const WEB_DIR = process.env.MUGEN_WEB_DIR;
const http = createServer((req, res) => {
  if (serveAttachment(req, res)) return;
  if (WEB_DIR) return serveStatic(WEB_DIR, req, res);
  res.writeHead(200, { "content-type": "text/plain" });
  res.end("Mugen server is running. Open the web app to use it.\n");
});
const wss = new WebSocketServer({ server: http, path: "/ws" });

const send = (ws: WebSocket, msg: ServerMessage) => {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
};
const broadcast = (msg: ServerMessage) => {
  for (const client of wss.clients) send(client, msg);
};

const orchestrator = new Orchestrator(broadcast);
const terminals = new TerminalHub();
const providers = new ProviderRegistry(broadcast);
void providers.refresh();

/** Git status of a thread's folder; for a worktree thread, also what a merge would bring. */
async function threadGit(thread: Thread): Promise<GitStatus> {
  const status = await gitStatus(thread.id, thread.cwd);
  const wt = thread.worktree;
  if (!wt || !status.repo) return status;
  return { ...status, worktree: { base: wt.baseBranch, unmerged: await unmergedCount(wt.repo, wt.baseBranch, wt.branch) } };
}

const allWorktrees = () => listWorktrees(worktreeRepos(), orchestrator.listThreads());

/** Each connection's running files.grep, ended when it asks for another. */
const searches = new WeakMap<WebSocket, AbortController>();

/** A file system error in words, without the full path Node puts in it. */
function fileError(err: unknown): string {
  const code = (err as NodeJS.ErrnoException).code;
  if (code === "EEXIST") return "Something with that name is already there.";
  if (code === "ENOTDIR") return "A file is in the way where a folder should be.";
  if (code === "EINVAL" || code === "ENAMETOOLONG") return "That name isn't allowed here.";
  if (code === "EPERM" || code === "EACCES" || code === "EBUSY") return "The system didn't allow it. Is it open in another program?";
  if (code === "ENOTEMPTY") return "That folder isn't empty.";
  return err instanceof Error ? err.message : String(err);
}

const fail = (ws: WebSocket) => (err: unknown) =>
  send(ws, { t: "error", message: err instanceof Error ? err.message : String(err) });

function handle(ws: WebSocket, msg: ClientMessage, viewer: (msg: ServerMessage) => void): void {
  switch (msg.t) {
    case "threads.list":
      return send(ws, { t: "threads", threads: orchestrator.listThreads() });
    case "thread.create":
      void orchestrator.createThread(msg).then((thread) => send(ws, { t: "thread.created", thread }), fail(ws));
      return;
    case "thread.open":
      return send(ws, {
        t: "history",
        threadId: msg.threadId,
        events: orchestrator.history(msg.threadId),
      });
    case "thread.update":
      return orchestrator.updateThread(msg.threadId, msg);
    case "thread.delete":
      // A thread's shells (`thread:<id>:<n>`, see the web's panelTabs.ts) end with it.
      terminals.closeWhere(`thread:${msg.threadId}:`);
      void orchestrator
        .deleteThread(msg.threadId)
        .then((note) => note && send(ws, { t: "notice", message: `Thread deleted. ${note}` }), fail(ws));
      return;
    case "folder.choose":
      return void chooseFolderNative(msg.defaultPath)
        .then((path) => send(ws, { t: "folder.chosen", requestId: msg.requestId, path }))
        .catch((err: unknown) =>
          send(ws, { t: "folder.chosen", requestId: msg.requestId, path: null, error: err instanceof Error ? err.message : String(err) }),
        );
    case "files.search":
      return void folderFiles(msg.cwd)
        .then((files) => send(ws, { t: "files", cwd: msg.cwd, query: msg.query, files: rankFiles(files, msg.query) }))
        .catch(() => send(ws, { t: "files", cwd: msg.cwd, query: msg.query, files: [] }));
    case "files.list":
      return void folderFiles(msg.cwd)
        .then((files) => send(ws, { t: "files.list", cwd: msg.cwd, files }))
        .catch((err: unknown) => send(ws, { t: "files.list", cwd: msg.cwd, files: [], error: err instanceof Error ? err.message : String(err) }));
    case "file.read":
      try {
        return send(ws, { t: "file.content", cwd: msg.cwd, path: msg.path, ...readFolderFile(msg.cwd, msg.path) });
      } catch (err) {
        return send(ws, { t: "file.content", cwd: msg.cwd, path: msg.path, text: null, note: err instanceof Error ? err.message : String(err) });
      }
    case "files.grep": {
      searches.get(ws)?.abort();
      const search = new AbortController();
      searches.set(ws, search);
      const answer = { t: "files.found" as const, requestId: msg.requestId, cwd: msg.cwd, query: msg.query };
      return void grepFolder(msg.cwd, msg.query, msg.matchCase === true, search.signal)
        .then((found) => !search.signal.aborted && send(ws, { ...answer, ...found }))
        .catch((err: unknown) => !search.signal.aborted && send(ws, { ...answer, matches: [], error: err instanceof Error ? err.message : String(err) }))
        .finally(() => searches.get(ws) === search && searches.delete(ws));
    }
    case "files.change": {
      const { change } = msg;
      const answer = { t: "files.changed" as const, requestId: msg.requestId, cwd: msg.cwd, change };
      const done = async (): Promise<string | undefined> => {
        if (change.op === "create") return createInFolder(msg.cwd, change.path, change.folder === true);
        if (change.op === "rename") return renameInFolder(msg.cwd, change.from, change.to);
        await deleteInFolder(msg.cwd, change.path, change.permanent === true);
      };
      return void done()
        .then((path) => send(ws, { ...answer, ...(path ? { path } : {}) }))
        .catch((err: unknown) => send(ws, { ...answer, error: fileError(err), ...(err instanceof NoTrash ? { noTrash: true } : {}) }))
        .finally(forgetFiles);
    }
    case "file.write": {
      const answer = { t: "file.saved" as const, requestId: msg.requestId, cwd: msg.cwd, path: msg.path };
      try {
        return send(ws, { ...answer, ...writeFolderFile(msg.cwd, msg.path, msg.text, msg.version) });
      } catch (err) {
        return send(ws, { ...answer, error: err instanceof Error ? err.message : String(err) });
      }
    }
    case "terminal.open":
      return void terminals.open(viewer, msg);
    case "terminal.input":
      return terminals.input(msg.terminalId, msg.data);
    case "terminal.resize":
      return terminals.resize(msg.terminalId, msg.cols, msg.rows);
    case "terminal.close":
      return terminals.close(msg.terminalId);
    case "commands.list":
      return send(ws, { t: "commands", cwd: msg.cwd, commands: agentCommands(msg.cwd) });
    case "folder.info":
      void repoInfo(msg.cwd)
        .then((repo) => send(ws, { t: "folder.info", cwd: msg.cwd, repo: repo !== null, branch: repo?.branch ?? null }))
        .catch(() => send(ws, { t: "folder.info", cwd: msg.cwd, repo: false, branch: null }));
      return;
    case "thread.archive":
      return orchestrator.archiveThread(msg.threadId, msg.archived);
    case "server.info":
      return send(ws, {
        t: "server.info",
        info: {
          version: MUGEN_VERSION,
          dataDir: DATA_DIR,
          address: `http://${HOST}:${PORT}`,
          platform: `${process.platform} ${process.arch}`,
          node: process.versions.node,
        },
      });
    case "turn.send":
      return orchestrator.sendTurn(msg.threadId, msg.text, msg.images);
    case "turn.interrupt":
      return orchestrator.interrupt(msg.threadId);
    case "flow.execute":
      return orchestrator.flowExecute(msg.threadId, msg.note);
    case "flow.leave":
      return orchestrator.flowLeave(msg.threadId);
    case "permission.answer":
      return orchestrator.answerPermission(msg.threadId, msg.requestId, msg.allow);
    case "git.status": {
      const thread = orchestrator.getThread(msg.threadId);
      void threadGit(thread).then((status) => send(ws, { t: "git.status", status }), fail(ws));
      return;
    }
    case "git.file": {
      const thread = orchestrator.getThread(msg.threadId);
      void gitFileDiff(thread.cwd, msg.path).then(
        (r) => send(ws, { t: "git.file", threadId: thread.id, path: msg.path, ...r }),
        fail(ws),
      );
      return;
    }
    case "git.commit": {
      const thread = orchestrator.getThread(msg.threadId);
      void gitCommit(thread.cwd, msg.message)
        .then(async (summary) => {
          send(ws, { t: "notice", message: `Committed: ${summary}` });
          send(ws, { t: "git.status", status: await threadGit(thread) });
        })
        .catch(fail(ws));
      return;
    }
    case "worktree.merge": {
      const thread = orchestrator.getThread(msg.threadId);
      if (!thread.worktree) return send(ws, { t: "error", message: "This thread works in its folder, not in its own worktree." });
      if (thread.running) return send(ws, { t: "error", message: "Wait for the turn to finish before merging." });
      void mergeWorktree(thread.worktree)
        .then(async (summary) => {
          send(ws, { t: "notice", message: summary });
          send(ws, { t: "git.status", status: await threadGit(thread) });
        })
        .catch(fail(ws));
      return;
    }
    case "worktrees.list":
      void allWorktrees().then((worktrees) => send(ws, { t: "worktrees", worktrees }), fail(ws));
      return;
    case "worktree.remove":
      void discardWorktree(msg.repo, msg.branch, msg.deleteBranch, orchestrator.listThreads())
        .then(async (summary) => {
          send(ws, { t: "notice", message: summary });
          send(ws, { t: "worktrees", worktrees: await allWorktrees() });
        })
        .catch(fail(ws));
      return;
    case "import.list":
      return send(ws, { t: "import.sessions", sessions: orchestrator.listImportable() });
    case "import.claude":
      return send(ws, { t: "thread.created", thread: orchestrator.importClaude(msg.sessionId) });
    case "providers.list":
      return send(ws, { t: "providers", providers: providers.list() });
    case "providers.refresh":
      void providers.refresh(msg.id ? [msg.id] : undefined).catch(fail(ws));
      return;
    case "provider.settings":
      return providers.updateSettings(msg.id, msg.patch);
    case "provider.action":
      void providers.act(msg.id, msg.action).catch(fail(ws));
      return;
  }
}

wss.on("connection", (ws, req) => {
  // Browsers send an Origin; only accept our own local pages.
  const origin = req.headers.origin;
  if (origin && !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
    ws.close(1008, "Origin not allowed");
    return;
  }
  const viewer = (msg: ServerMessage) => send(ws, msg);
  ws.on("close", () => terminals.detach(viewer));
  ws.on("message", (raw) => {
    try {
      handle(ws, JSON.parse(String(raw)) as ClientMessage, viewer);
    } catch (err) {
      send(ws, { t: "error", message: err instanceof Error ? err.message : String(err) });
    }
  });
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    terminals.closeAll();
    process.exit(0);
  });
}

http.listen(PORT, HOST, () => {
  console.log(`Mugen server on http://${HOST}:${PORT} (data: ${DATA_DIR})`);
});
