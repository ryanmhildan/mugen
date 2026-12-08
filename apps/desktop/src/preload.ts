import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import type { DesktopBridge, UpdateInfo } from "@mugen/contracts";

// The page runs sandboxed without Node; this is all it gets from the desktop app.
const bridge: DesktopBridge = {
  chooseFolder: (defaultPath) => ipcRenderer.invoke("mugen:folder:choose", defaultPath),
  updates: {
    get: () => ipcRenderer.invoke("mugen:updates:get"),
    check: () => ipcRenderer.invoke("mugen:updates:check"),
    install: () => ipcRenderer.invoke("mugen:updates:install"),
    setAuto: (on) => ipcRenderer.invoke("mugen:updates:auto", on),
    onChange: (listener) => {
      const handler = (_event: IpcRendererEvent, info: UpdateInfo) => listener(info);
      ipcRenderer.on("mugen:updates", handler);
      return () => ipcRenderer.removeListener("mugen:updates", handler);
    },
  },
};
contextBridge.exposeInMainWorld("mugenDesktop", bridge);
