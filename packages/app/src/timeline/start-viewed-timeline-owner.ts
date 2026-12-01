import type { ViewedTimelineSync } from "./viewed-timeline-sync";

interface ConnectionStateSource {
  getConnectionState(): { status: string };
}

/**
 * Starts the timeline owner a session creates for one daemon client.
 *
 * The session provider builds a new owner whenever its client changes, and a new owner starts
 * disconnected. An online client replacement leaves isConnected unchanged, so seed each new owner
 * from the client it is bound to. The desktop app does this on every launch: it connects over relay,
 * then adopts an already-connected local client while the host stays online. Without the seed, no
 * chat opened afterwards subscribes or fetches its timeline, and every agent waits on a spinner.
 * Ported from Paseo #11029.
 */
export function startViewedTimelineOwner(
  owner: Pick<ViewedTimelineSync, "setActive" | "setConnected">,
  input: { client: ConnectionStateSource; isAppVisible: boolean },
): void {
  owner.setActive(input.isAppVisible);
  owner.setConnected(input.client.getConnectionState().status === "connected");
}
