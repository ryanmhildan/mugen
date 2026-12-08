import { useEffect, useState } from "react";
import type { DesktopBridge, UpdateInfo, UpdateState } from "@mugen/contracts";

declare global {
  interface Window {
    /** Set by the desktop app's preload; absent in a browser. */
    mugenDesktop?: DesktopBridge;
  }
}

/** The desktop app's updater, or null in a browser. */
export function useUpdates(): { info: UpdateInfo | null; bridge: DesktopBridge["updates"] | null } {
  const bridge = window.mugenDesktop?.updates ?? null;
  const [info, setInfo] = useState<UpdateInfo | null>(null);
  useEffect(() => {
    if (!bridge) return;
    void bridge.get().then(setInfo);
    return bridge.onChange(setInfo);
  }, [bridge]);
  return { info, bridge };
}

/** One line about the updater's state. */
export function updateText(state: UpdateState): string {
  switch (state.status) {
    case "idle":
      return "Not checked yet.";
    case "checking":
      return "Checking for updates…";
    case "none":
      return "Mugen is up to date.";
    case "downloading":
      return `Downloading Mugen ${state.version}… ${state.percent}%`;
    case "ready":
      return `Mugen ${state.version} is ready. Restart to install it.`;
    case "error":
      return `Update check failed: ${state.message}`;
  }
}
