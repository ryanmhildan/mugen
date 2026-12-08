import { createContext, useContext } from "react";
import { PROVIDERS, type ProviderId, type ProviderInfo } from "@mugen/contracts";

/** Provider settings and status from the server, for any screen that needs them. */
export const ProvidersContext = createContext<ProviderInfo[]>([]);

export function useProviders() {
  const list = useContext(ProvidersContext);
  const info = (id: ProviderId) => list.find((p) => p.id === id);
  return {
    list,
    /** Until the server answers, every provider counts as enabled. */
    enabled: (id: ProviderId) => info(id)?.settings.enabled ?? true,
    name: (id: ProviderId) =>
      info(id)?.settings.displayName || PROVIDERS.find((p) => p.id === id)?.label || id,
  };
}
