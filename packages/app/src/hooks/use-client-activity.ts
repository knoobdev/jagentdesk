import { useEffect, useRef } from "react";
import { AppState } from "react-native";
import type { DaemonClient } from "@jagentdesk/client/internal/daemon-client";
import { getIsElectron, isWeb, isNative } from "@/constants/platform";
import { readDesktopSystemIdleTimeMs } from "@/desktop/electron/idle";
import { invokeDesktopCommand } from "@/desktop/electron/invoke";
import {
  type ClientActivityTracker,
  createClientActivityTracker,
  HEARTBEAT_INTERVAL_MS,
} from "./client-activity-tracker";
import { subscribeNativeUserActivity } from "./native-user-activity";

interface ClientActivityOptions {
  client: DaemonClient;
  focusedAgentId: string | null;
  focusedTerminalId: string | null;
  onAppResumed?: (awayMs: number) => void;
}

/**
 * Handles client activity reporting:
 * - Heartbeat sending every 15 seconds
 * - App visibility tracking
 * - Records lastActivityAt only on real user activity (not on heartbeat)
 */
export function useClientActivity({
  client,
  focusedAgentId,
  focusedTerminalId,
  onAppResumed,
}: ClientActivityOptions): void {
  const onAppResumedRef = useRef(onAppResumed);
  onAppResumedRef.current = onAppResumed;

  // The host runtime swaps its DaemonClient on a connection switch while this hook stays mounted
  // (SessionProvider is keyed by server id), and the daemon resumes the same session for it. The
  // tracker outlives that swap, so it always talks to the current client: heartbeats sent to the
  // closed one were dropped, and the daemon kept the session's last visibility, e.g. "hidden"
  // with the host stats row stuck at "–".
  const clientRef = useRef(client);
  clientRef.current = client;

  const trackerRef = useRef<ClientActivityTracker | null>(null);
  if (!trackerRef.current) {
    trackerRef.current = createClientActivityTracker({
      client: {
        get isConnected() {
          return clientRef.current.isConnected;
        },
        sendHeartbeat: (payload) => clientRef.current.sendHeartbeat(payload),
      },
      deviceType: isWeb ? "web" : "mobile",
      initialFocusedAgentId: focusedAgentId,
      initialFocusedTerminalId: focusedTerminalId,
      initialAppVisible: AppState.currentState === "active",
      now: () => Date.now(),
      onAppResumed: (awayMs) => onAppResumedRef.current?.(awayMs),
    });
  }
  const tracker = trackerRef.current;

  // Track app visibility via AppState (native).
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (nextState) => {
      tracker.notifyAppVisibility(nextState === "active");
      tracker.sendHeartbeat();
    });
    return () => subscription.remove();
  }, [tracker]);

  // Track touches and typing on native, where the DOM listeners below don't exist.
  useEffect(() => {
    if (!isNative) return;
    return subscribeNativeUserActivity(() => {
      tracker.recordUserActivity();
      tracker.maybeSendImmediateHeartbeat();
    });
  }, [tracker]);

  // Track user activity and visibility on web.
  useEffect(() => {
    if (isNative) return;
    if (typeof document === "undefined") return;

    const handleUserActivity = () => {
      tracker.recordUserActivity();
      tracker.maybeSendImmediateHeartbeat();
    };

    // Every visibility change goes out right away, unthrottled: the daemon pauses the sampling
    // that only feeds this screen (host stats, progress, detached processes) while the app is
    // hidden and resumes it on the visible heartbeat (spec 47.1, B4).
    const handleVisibilityChange = () => {
      const visible = document.visibilityState === "visible";
      const { changed } = tracker.notifyAppVisibility(visible);
      if (changed) tracker.sendHeartbeat();
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("focus", handleUserActivity);
    window.addEventListener("pointerdown", handleUserActivity, { passive: true });
    window.addEventListener("keydown", handleUserActivity);
    window.addEventListener("wheel", handleUserActivity, { passive: true });
    window.addEventListener("touchstart", handleUserActivity, { passive: true });

    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("focus", handleUserActivity);
      window.removeEventListener("pointerdown", handleUserActivity);
      window.removeEventListener("keydown", handleUserActivity);
      window.removeEventListener("wheel", handleUserActivity);
      window.removeEventListener("touchstart", handleUserActivity);
    };
  }, [tracker]);

  // Send heartbeat on focused agent change.
  useEffect(() => {
    tracker.setFocusedAgentId(focusedAgentId);
  }, [focusedAgentId, tracker]);

  // Send heartbeat on focused terminal change.
  useEffect(() => {
    tracker.setFocusedTerminalId(focusedTerminalId);
  }, [focusedTerminalId, tracker]);

  // Periodic heartbeat gated by connection status.
  useEffect(() => {
    let intervalId: ReturnType<typeof setInterval> | null = null;

    let disposed = false;
    // Electron: a backgrounded desktop window still reports presence from OS-wide activity. The
    // system idle time only feeds the heartbeat, so read it right before each periodic heartbeat
    // instead of polling it on its own timer (spec 47.1: no idle IPC every few seconds).
    const periodicHeartbeat = () => {
      if (!getIsElectron()) {
        tracker.sendHeartbeat();
        return;
      }
      void readDesktopSystemIdleTimeMs(invokeDesktopCommand).then((systemIdleMs) => {
        if (disposed) return;
        tracker.notifySystemIdleMs(systemIdleMs);
        tracker.sendHeartbeat();
        return;
      });
    };

    const start = () => {
      if (intervalId) clearInterval(intervalId);
      tracker.sendHeartbeat();
      intervalId = setInterval(periodicHeartbeat, HEARTBEAT_INTERVAL_MS);
    };

    const stop = () => {
      if (intervalId) {
        clearInterval(intervalId);
        intervalId = null;
      }
    };

    const unsubscribe = client.subscribeConnectionStatus((state) => {
      if (state.status === "connected") {
        start();
      } else {
        stop();
      }
    });

    return () => {
      disposed = true;
      unsubscribe();
      stop();
    };
  }, [client, tracker]);
}
