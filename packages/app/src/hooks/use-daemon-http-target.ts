import { useCallback } from "react";
import { getHostRuntimeStore, useHosts } from "@/runtime/host-runtime";
import { resolveDaemonDownloadTarget, type DownloadTarget } from "@/stores/download-store";

/**
 * A getter for the host's HTTP origin (and Basic auth) when the app reaches it over a direct TCP
 * connection, for streaming large files from `/api/files/download`; null over relay, SSH, sockets
 * and pipes, which only have the session socket. Read at call time: the active connection changes.
 */
export function useDaemonHttpTarget(serverId: string): () => DownloadTarget | null {
  const hosts = useHosts();
  return useCallback(() => {
    const daemon = hosts.find((host) => host.serverId === serverId);
    const activeConnectionId =
      getHostRuntimeStore().getSnapshot(serverId)?.activeConnectionId ?? null;
    const target = resolveDaemonDownloadTarget(daemon, activeConnectionId);
    return target?.baseUrl ? target : null;
  }, [hosts, serverId]);
}
