import { useEffect, useState } from "react";
import type { HostStatsSample } from "@jagentdesk/protocol/host-stats";
import { useHostFeature } from "@/runtime/host-features";
import { useHostRuntimeClient, useHostRuntimeIsConnected } from "@/runtime/host-runtime";
import { mergeHostStatsSample } from "./format";

interface HostStatsState {
  serverId: string;
  sample: HostStatsSample;
}

/** Whether the host is connected and reports machine stats; without it there is no row. */
export function useHostStatsAvailable(serverId: string): boolean {
  const supported = useHostFeature(serverId, "hostStats");
  const connected = useHostRuntimeIsConnected(serverId);
  return supported && connected;
}

/**
 * The host's latest machine stats while `visible` (ADR-0066). The subscription lives only while
 * the row is on screen: the daemon samples only for subscribed clients, so a hidden sidebar or a
 * closed drawer costs the host nothing.
 */
export function useHostStatsSample(serverId: string, visible: boolean): HostStatsSample | null {
  const client = useHostRuntimeClient(serverId);
  const available = useHostStatsAvailable(serverId);
  const [state, setState] = useState<HostStatsState | null>(null);
  useEffect(() => {
    if (!visible || !available || !client) return;
    return client.subscribeHostStats((sample) =>
      setState((previous) => ({
        serverId,
        sample: mergeHostStatsSample(
          previous?.serverId === serverId ? previous.sample : null,
          sample,
        ),
      })),
    );
  }, [available, client, serverId, visible]);
  return state?.serverId === serverId ? state.sample : null;
}
