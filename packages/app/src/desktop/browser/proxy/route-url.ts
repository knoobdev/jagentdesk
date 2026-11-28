import { getIsElectron } from "@/constants/platform";
import {
  shouldOpenUrlInProxiedWorkspaceBrowser,
  type HostBrowserRouting,
} from "./internal/classify";

// Link helpers (terminal, chat, workspace scripts) ask this module instead of the bridge: the
// bridge reads the host runtime, which plain helpers and their tests must not load. The bridge
// registers its reader when the host runtime loads it (handler.ts → proxy → bridge).
let readRouting: ((serverId: string) => HostBrowserRouting) | null = null;

export function setHostBrowserRoutingReader(
  reader: (serverId: string) => HostBrowserRouting,
): void {
  readRouting = reader;
}

/** A loopback URL of a workspace on a host that carries the tunnel opens in an in-app tab. */
export function shouldRouteWorkspaceUrlToProxiedBrowser(input: {
  serverId: string;
  url: string;
}): boolean {
  if (!getIsElectron() || !readRouting) {
    return false;
  }
  return shouldOpenUrlInProxiedWorkspaceBrowser({
    isElectron: true,
    url: input.url,
    routing: readRouting(input.serverId),
  });
}
