import type { HostRuntimeConnectionStatus } from "@/runtime/host-runtime";
/** The Connection card's words for a host that is not online (never the raw status, e.g. "error"). */
export function connectionStatusLabel(status: HostRuntimeConnectionStatus | undefined): string {
  switch (status) {
    case "connecting":
      return "Connecting…";
    case "offline":
    case "error":
      return "Offline · Reconnecting…";
    case "online":
      return "Online";
    default:
      return "Disconnected";
  }
}
