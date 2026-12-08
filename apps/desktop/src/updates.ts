import { app, ipcMain, type IpcMainInvokeEvent, type WebContents } from "electron";
import { autoUpdater } from "electron-updater";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { UpdateInfo, UpdateState } from "@mugen/contracts";

// Updates come from the GitHub releases named in electron-builder.yml
// (`publish`), through the latest.yml each release carries. A found update is
// downloaded in the background and installed when the user restarts Mugen,
// or when Mugen quits.

const EVERY = 4 * 60 * 60 * 1000;
const prefsFile = () => join(app.getPath("userData"), "updates.json");

function readAuto(): boolean {
  try {
    return JSON.parse(readFileSync(prefsFile(), "utf8")).auto !== false;
  } catch {
    return true;
  }
}

function friendly(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err);
  if (/latest\.yml|404|HttpError: 404/i.test(text)) return "No update information was found on GitHub for this version yet.";
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|ERR_INTERNET_DISCONNECTED|net::/i.test(text)) return "Could not reach GitHub. Check your connection.";
  return text.split("\n")[0].slice(0, 200);
}

/**
 * Sets up the updater and its IPC. `page` is the window's page, the only one
 * allowed to ask; `beforeInstall` runs before Mugen quits to install.
 */
export function setupUpdates(page: () => WebContents | undefined, beforeInstall: () => void): void {
  // MUGEN_UPDATE_CONFIG points an unpackaged build at a test feed.
  const testConfig = process.env.MUGEN_UPDATE_CONFIG;
  const enabled = app.isPackaged || Boolean(testConfig);
  if (testConfig) {
    autoUpdater.forceDevUpdateConfig = true;
    autoUpdater.updateConfigPath = testConfig;
  }
  autoUpdater.autoDownload = true;
  // A test feed never installs anything on its own.
  autoUpdater.autoInstallOnAppQuit = !testConfig;
  autoUpdater.logger = null;

  let auto = readAuto();
  let state: UpdateState = { status: "idle" };
  const info = (): UpdateInfo => ({ enabled, auto, version: app.getVersion(), state });
  const set = (next: UpdateState) => {
    state = next;
    page()?.send("mugen:updates", info());
  };

  autoUpdater.on("checking-for-update", () => set({ status: "checking" }));
  autoUpdater.on("update-not-available", () => set({ status: "none", checkedAt: new Date().toISOString() }));
  autoUpdater.on("update-available", (u) => set({ status: "downloading", version: u.version, percent: 0 }));
  autoUpdater.on("download-progress", (p) => {
    if (state.status === "downloading") set({ ...state, percent: Math.round(p.percent) });
  });
  autoUpdater.on("update-downloaded", (u) => set({ status: "ready", version: u.version }));
  autoUpdater.on("error", (err) => set({ status: "error", message: friendly(err) }));

  const check = async () => {
    if (!enabled || ["checking", "downloading", "ready"].includes(state.status)) return;
    try {
      await autoUpdater.checkForUpdates();
    } catch (err) {
      set({ status: "error", message: friendly(err) });
    }
  };

  const fromPage = (event: IpcMainInvokeEvent) => {
    if (event.sender !== page()) throw new Error("Not allowed.");
  };
  ipcMain.handle("mugen:updates:get", (e) => (fromPage(e), info()));
  ipcMain.handle("mugen:updates:check", (e) => (fromPage(e), check()));
  ipcMain.handle("mugen:updates:install", (e) => {
    fromPage(e);
    if (state.status !== "ready") return;
    beforeInstall();
    // Silent: the installer reuses the folder the user chose the first time.
    autoUpdater.quitAndInstall(true, true);
  });
  ipcMain.handle("mugen:updates:auto", (e, on: unknown) => {
    fromPage(e);
    auto = on === true;
    writeFileSync(prefsFile(), JSON.stringify({ auto }));
    if (auto) void check();
    return info();
  });

  if (!enabled) return;
  setTimeout(() => auto && void check(), 10_000);
  setInterval(() => auto && void check(), EVERY);
}
