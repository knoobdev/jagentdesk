import { create } from "zustand";
import type { HostRuntimeConnectionStatus } from "@/runtime/host-runtime";

/**
 * A Direct connection the daemon refused for its password (Paseo #11895, adapted). JAgentDesk checks
 * the daemon password at the WebSocket upgrade and closes with 4401 and one of these reasons, so the
 * close reason is the refusal; there is no `hello.rejected` message. Paired relay and Tailscale
 * connections never carry a password and never produce these reasons.
 */
export type HostPasswordRefusal = "password_required" | "incorrect_password";

const REFUSAL_BY_CLOSE_REASON: Record<string, HostPasswordRefusal> = {
  "Password required": "password_required",
  "Incorrect password": "incorrect_password",
};

export function resolveHostPasswordRefusal(input: {
  connectionStatus: HostRuntimeConnectionStatus | null | undefined;
  lastError: string | null | undefined;
}): HostPasswordRefusal | null {
  if (!input.connectionStatus || input.connectionStatus === "online") return null;
  const reason = input.lastError?.trim();
  if (!reason) return null;
  return REFUSAL_BY_CLOSE_REASON[reason] ?? null;
}

interface HostPasswordSheetState {
  serverId: string | null;
  open: (serverId: string) => void;
  close: () => void;
}

/** The one host whose password sheet is open; the sheet is mounted once at the app root. */
export const useHostPasswordSheetStore = create<HostPasswordSheetState>((set) => ({
  serverId: null,
  open: (serverId) => set({ serverId }),
  close: () => set({ serverId: null }),
}));

export type HostPasswordSheetPhase =
  | { kind: "editing"; error: HostPasswordRefusal | null }
  | { kind: "submitted"; clientGeneration: number };

/**
 * Advances the sheet after the user submits a password. Saving it rebuilds the host's client, so
 * a refusal counts only once it comes from a newer client generation than the one that was
 * refused; the refusal that opened the sheet is not the answer to the new password. Returns
 * "connected" when the sheet can close.
 */
export function nextHostPasswordSheetPhase(input: {
  phase: HostPasswordSheetPhase;
  connectionStatus: HostRuntimeConnectionStatus | null | undefined;
  clientGeneration: number;
  refusal: HostPasswordRefusal | null;
}): HostPasswordSheetPhase | "connected" {
  const { phase, connectionStatus, clientGeneration, refusal } = input;
  if (phase.kind === "editing") return phase;
  if (connectionStatus === "online") return "connected";
  if (clientGeneration > phase.clientGeneration && refusal) {
    return { kind: "editing", error: refusal };
  }
  return phase;
}
