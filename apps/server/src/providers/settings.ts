import type { ProviderId, ProviderSettings } from "@mugen/contracts";
import { readSetting, writeSetting } from "../db.ts";

const DEFAULTS: ProviderSettings = { enabled: true, displayName: "", binaryPath: "" };

export function getProviderSettings(id: ProviderId): ProviderSettings {
  return readSetting(`provider.${id}`, DEFAULTS);
}

export function updateProviderSettings(id: ProviderId, patch: Partial<ProviderSettings>): ProviderSettings {
  const next: ProviderSettings = { ...getProviderSettings(id) };
  if (typeof patch.enabled === "boolean") next.enabled = patch.enabled;
  if (typeof patch.displayName === "string") next.displayName = patch.displayName.trim().slice(0, 40);
  if (typeof patch.binaryPath === "string") next.binaryPath = patch.binaryPath.trim();
  writeSetting(`provider.${id}`, next);
  return next;
}
