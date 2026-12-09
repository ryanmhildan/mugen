import { app, BrowserWindow, dialog, ipcMain, shell } from "electron";
import { spawn, type ChildProcess } from "node:child_process";
import { createWriteStream, existsSync, statSync } from "node:fs";
import { get } from "node:http";
import { createServer } from "node:net";
import { join } from "node:path";
import { setupUpdates } from "./updates.ts";

// The desktop shell: starts the Mugen server as a Node process (Electron's own
// binary with ELECTRON_RUN_AS_NODE) and shows the web app in a window.
// `--dev` loads the Vite dev server instead and starts nothing.

const DEV = process.argv.includes("--dev");
const DEV_URL = process.env.MUGEN_DESKTOP_URL ?? "http://localhost:5180";
// A fixed port keeps the page's origin, and with it saved preferences, the same.
const PREFERRED_PORT = 4871;

let server: ChildProcess | null = null;
let window: BrowserWindow | null = null;
let quitting = false;

function portFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = createServer()
      .once("error", () => resolve(false))
      .once("listening", () => probe.close(() => resolve(true)))
      .listen(port, "127.0.0.1");
  });
}

function anyPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer()
      .once("error", reject)
      .listen(0, "127.0.0.1", () => {
        const { port } = probe.address() as { port: number };
        probe.close(() => resolve(port));
      });
  });
}

function waitForServer(url: string, timeoutMs: number): Promise<void> {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const attempt = () => {
      get(url, (res) => {
        res.resume();
        resolve();
      }).on("error", () => {
        if (Date.now() - started > timeoutMs) reject(new Error("The Mugen server did not start."));
        else setTimeout(attempt, 150);
      });
    };
    attempt();
  });
}

async function startServer(): Promise<string> {
  const port = (await portFree(PREFERRED_PORT)) ? PREFERRED_PORT : await anyPort();
  // The installer unpacks the server and web app next to app.asar (asarUnpack).
  const resources = join(app.getAppPath().replace(/app\.asar$/, "app.asar.unpacked"), "out");
  const log = createWriteStream(join(app.getPath("userData"), "server.log"), { flags: "w" });
  server = spawn(process.execPath, [join(resources, "server", "index.mjs")], {
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: "1",
      MUGEN_PORT: String(port),
      MUGEN_WEB_DIR: join(resources, "web"),
      // The installer does not ship the SDK's own Claude Code; use the user's.
      MUGEN_SYSTEM_CLAUDE: "1",
    },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  server.stdout?.pipe(log);
  server.stderr?.pipe(log);
  server.once("exit", (code) => {
    server = null;
    if (!quitting) {
      dialog.showErrorBox("Mugen", `The Mugen server stopped (code ${code}). See server.log in ${app.getPath("userData")}.`);
      app.quit();
    }
  });
  const url = `http://127.0.0.1:${port}`;
  await waitForServer(url, 20_000);
  return url;
}

function createWindow(url: string): void {
  const icon = join(app.getAppPath(), "out", "icon.png");
  window = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 720,
    minHeight: 480,
    title: "Mugen",
    backgroundColor: "#0a0a0a", // --gray-0, shown before the page paints
    autoHideMenuBar: true,
    show: false,
    ...(existsSync(icon) ? { icon } : {}),
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      preload: join(app.getAppPath(), "out", "preload.cjs"),
      // The Browser panel; guarded in guardWebviews.
      webviewTag: true,
    },
  });
  const origin = new URL(url).origin;
  // Links leave the app for the user's browser; the window only shows Mugen.
  window.webContents.setWindowOpenHandler(({ url: target }) => {
    if (/^https?:\/\//.test(target)) void shell.openExternal(target);
    return { action: "deny" };
  });
  window.webContents.on("will-navigate", (event, target) => {
    if (new URL(target).origin !== origin) {
      event.preventDefault();
      if (/^https?:\/\//.test(target)) void shell.openExternal(target);
    }
  });
  window.once("ready-to-show", () => window?.show());
  window.on("closed", () => (window = null));
  void window.loadURL(url);
}

/**
 * The Browser panel's <webview>s only show web pages: no preload, no Node, no
 * Mugen bridge, their own session (persist:mugen-browser). A page's new windows
 * open in the same view; anything but http(s) is refused.
 */
function guardWebviews(): void {
  app.on("web-contents-created", (_e, contents) => {
    contents.on("will-attach-webview", (event, prefs, params) => {
      delete prefs.preload;
      prefs.nodeIntegration = false;
      prefs.nodeIntegrationInSubFrames = false;
      prefs.contextIsolation = true;
      prefs.sandbox = true;
      prefs.webviewTag = false;
      if (!/^https?:\/\//.test(params.src) || params.partition !== "persist:mugen-browser") event.preventDefault();
    });
    if (contents.getType() !== "webview") return;
    contents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//.test(url)) void contents.loadURL(url);
      return { action: "deny" };
    });
    contents.on("will-navigate", (event, url) => {
      if (!/^https?:\/\//.test(url)) event.preventDefault();
    });
  });
}

app.on("before-quit", () => {
  quitting = true;
  server?.kill();
});

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  app.on("window-all-closed", () => app.quit());
  guardWebviews();
  app.whenReady().then(async () => {
    setupUpdates(
      () => window?.webContents,
      () => (quitting = true),
    );
    // The system's folder dialog, for "Choose a different folder" on the new-thread screen.
    ipcMain.handle("mugen:folder:choose", async (event, start: unknown) => {
      if (!window || event.sender !== window.webContents) throw new Error("Not allowed.");
      const from = typeof start === "string" && existsSync(start) && statSync(start).isDirectory() ? start : undefined;
      const result = await dialog.showOpenDialog(window, {
        title: "Choose a project folder",
        properties: ["openDirectory", "createDirectory"],
        ...(from ? { defaultPath: from } : {}),
      });
      return result.canceled ? null : (result.filePaths[0] ?? null);
    });
    try {
      createWindow(DEV ? DEV_URL : await startServer());
    } catch (err) {
      dialog.showErrorBox("Mugen", err instanceof Error ? err.message : String(err));
      app.quit();
    }
  });
}
