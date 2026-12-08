import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import {
  getHostRuntimeStore,
  type HostRuntimeConnectionStatus,
  useHostRuntimeConnectionStatus,
  useHostRuntimeSnapshot,
  useHosts,
} from "@/runtime/host-runtime";

export type HostConnectionNoticeState = "hidden" | "reconnecting" | "offline" | "stopped";

/**
 * What a chat says about its host while it is not connected (spec 10 §18.4, 2026-12-07). The bar
 * above the composer and the strip above the chat both read it, so they never disagree.
 *
 * A host still trying, or not tried yet, is reconnecting; one that reported itself gone or failed
 * is offline, and the app keeps retrying it. A local host that used up its retry budget
 * (`localRetriesExhausted`, REQ 4 in `runtime/host-runtime.ts`) is no longer being retried, so
 * nothing may say it is reconnecting; the notice offers Retry instead.
 */
export function resolveHostConnectionNotice(
  status: HostRuntimeConnectionStatus,
  retriesExhausted = false,
): HostConnectionNoticeState {
  if (status === "online") return "hidden";
  if (retriesExhausted) return "stopped";
  switch (status) {
    case "offline":
    case "error":
      return "offline";
    case "connecting":
    case "idle":
      return "reconnecting";
  }
}

const LABEL_KEY = {
  reconnecting: "composer.connection.reconnectingTo",
  offline: "composer.connection.offlineReconnecting",
  stopped: "composer.connection.cantReach",
} as const;

export interface HostConnectionNotice {
  state: HostConnectionNoticeState;
  /** Empty while hidden. */
  label: string;
  /** Clears the local retry budget and tries again; for the `stopped` state. */
  retry: () => void;
}

export function useHostConnectionNotice(serverId: string): HostConnectionNotice {
  const status = useHostRuntimeConnectionStatus(serverId);
  const retriesExhausted = useHostRuntimeSnapshot(serverId)?.localRetriesExhausted ?? false;
  const hosts = useHosts();
  const { t } = useTranslation();
  const retry = useCallback(() => {
    const store = getHostRuntimeStore();
    store.resetLocalRetries(serverId);
    void store.runProbeCycleNow(serverId);
  }, [serverId]);
  const state = serverId ? resolveHostConnectionNotice(status, retriesExhausted) : "hidden";
  if (state === "hidden") return { state, label: "", retry };
  const hostName = hosts.find((host) => host.serverId === serverId)?.label || serverId;
  return { state, label: t(LABEL_KEY[state], { hostName }), retry };
}
