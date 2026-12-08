import { useEffect, useRef, useState } from "react";
import { HOST_STATS_INTERVAL_MS, type HostStatsSample } from "@jagentdesk/protocol/host-stats";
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
 * Spec 47.1: each new sample repaints the row and makes the GPU process draw a frame. While the
 * window is on screen but not focused the row moves at most this often, and the daemon is asked
 * to read the host only this often for it; focusing it shows the newest sample at once and asks
 * for the default pace again. Older daemons ignore the ask, so the row still holds samples back.
 */
export const HOST_STATS_UNFOCUSED_REFRESH_MS = 10_000;

/**
 * The host's latest machine stats while `visible` (ADR-0066). The subscription lives only while
 * the row is on screen: the daemon samples only for subscribed clients, so a hidden sidebar or a
 * closed drawer costs the host nothing. While `focused` is false a new sample is shown at most
 * every HOST_STATS_UNFOCUSED_REFRESH_MS.
 */
export function useHostStatsSample(
  serverId: string,
  visible: boolean,
  focused = true,
): HostStatsSample | null {
  const client = useHostRuntimeClient(serverId);
  const available = useHostStatsAvailable(serverId);
  const [state, setState] = useState<HostStatsState | null>(null);
  const focusedRef = useRef(focused);
  const pending = useRef<{ serverId: string; sample: HostStatsSample } | null>(null);
  const shownAt = useRef(0);
  const listenerRef = useRef<((sample: HostStatsSample) => void) | null>(null);
  useEffect(() => {
    if (!visible || !available || !client) return;
    const show = (sample: HostStatsSample) => {
      pending.current = null;
      shownAt.current = Date.now();
      setState((previous) => ({
        serverId,
        sample: mergeHostStatsSample(
          previous?.serverId === serverId ? previous.sample : null,
          sample,
        ),
      }));
    };
    const listener = (sample: HostStatsSample) => {
      // A daemon reading at this pace lands a little early or late; half a default interval of
      // slack keeps one that is early from waiting a whole extra round.
      const quiet =
        !focusedRef.current &&
        Date.now() - shownAt.current < HOST_STATS_UNFOCUSED_REFRESH_MS - HOST_STATS_INTERVAL_MS / 2;
      if (quiet) {
        // Folded into what is waiting, so a sample that only carries some parts is not lost.
        const waiting = pending.current?.serverId === serverId ? pending.current.sample : null;
        pending.current = { serverId, sample: mergeHostStatsSample(waiting, sample) };
        return;
      }
      show(sample);
    };
    listenerRef.current = listener;
    const stop = client.subscribeHostStats(listener, {
      intervalMs: focusedRef.current ? null : HOST_STATS_UNFOCUSED_REFRESH_MS,
    });
    return () => {
      listenerRef.current = null;
      stop();
    };
  }, [available, client, serverId, visible]);
  useEffect(() => {
    focusedRef.current = focused;
    const listener = listenerRef.current;
    if (client && listener)
      client.setHostStatsInterval(listener, focused ? null : HOST_STATS_UNFOCUSED_REFRESH_MS);
    const waiting = pending.current;
    if (!focused || !waiting || waiting.serverId !== serverId) return;
    pending.current = null;
    shownAt.current = Date.now();
    setState((previous) => ({
      serverId,
      sample: mergeHostStatsSample(
        previous?.serverId === serverId ? previous.sample : null,
        waiting.sample,
      ),
    }));
  }, [client, focused, serverId]);
  return state?.serverId === serverId ? state.sample : null;
}
