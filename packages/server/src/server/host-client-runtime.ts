// The daemon talks to other hosts through @jagentdesk/client, which brings the generated
// WebSocket validator (tens of MB of source) with DaemonClient. It loads on the first
// connection to another host, so a daemon without connected hosts never holds it.

type DaemonClientModule = typeof import("@jagentdesk/client/internal/daemon-client");
type HostClientNodeModule = typeof import("@jagentdesk/client/node");

let daemonClientModule: DaemonClientModule | undefined;
let hostClientNodeModule: HostClientNodeModule | undefined;

export async function loadDaemonClient(): Promise<DaemonClientModule> {
  daemonClientModule ??= await import("@jagentdesk/client/internal/daemon-client");
  return daemonClientModule;
}

/** The client module when something already loaded it; errors it throws imply it is loaded. */
export function loadedDaemonClient(): DaemonClientModule | undefined {
  return daemonClientModule;
}

export async function loadHostClientNode(): Promise<HostClientNodeModule> {
  hostClientNodeModule ??= await import("@jagentdesk/client/node");
  return hostClientNodeModule;
}

/** For code that only runs after `loadHostClientNode()` resolved (a host link exists). */
export function hostClientNode(): HostClientNodeModule {
  if (!hostClientNodeModule) {
    throw new Error("@jagentdesk/client/node is not loaded; await loadHostClientNode() first");
  }
  return hostClientNodeModule;
}
