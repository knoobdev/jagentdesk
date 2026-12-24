import { getHostRuntimeStore, type HostRuntimeConnectionStatus } from "@/runtime/host-runtime";

/** The live connection this app has to a host, or null when the host is not in its list. */
export function hostConnectionStatus(serverId: string): HostRuntimeConnectionStatus | null {
  const store = getHostRuntimeStore();
  if (!store.getHosts().some((host) => host.serverId === serverId)) return null;
  return store.getSnapshot(serverId)?.connectionStatus ?? "connecting";
}
