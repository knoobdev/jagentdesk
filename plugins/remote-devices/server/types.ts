// Shared records and errors of the Remote devices built-in (spec 45, ADR-0072).
import type {
  DeviceCapability,
  DeviceChild,
  DeviceDisplay,
  DeviceFeatures,
  DeviceFileRoot,
  DeviceInfo,
  DevicePolicy,
  DeviceScreen,
  DeviceStatus,
} from "@jagentdesk/protocol/remote-devices/wire";

/** A paired device as the daemon persists it (`remote-devices/devices.json`). */
export interface DeviceRecord {
  deviceId: string;
  /** Ed25519 public key, base64url. */
  publicKey: string;
  info: DeviceInfo;
  pairedAtMs: number;
  lastSeenMs: number;
  policy: DevicePolicy;
  capabilities: DeviceCapability[];
  fileRoots: DeviceFileRoot[];
  screen?: DeviceScreen;
  children?: DeviceChild[];
  status?: DeviceStatus;
  /** Video encoders, cursor, clipboard, pointer and display abilities (ADR-0076). */
  features?: DeviceFeatures;
  /** Monitors of a multi-display desktop. */
  displays?: DeviceDisplay[];
  /** Disconnect in the app (ADR-0074 §5): admission parks the socket until Reconnect. */
  disconnectedByHost?: boolean;
}

/**
 * What tools and the app address: a device, or an iOS host child as `<deviceId>/<childId>`.
 */
export interface DeviceTarget {
  key: string;
  deviceId: string;
  childId?: string;
}

export function parseTargetKey(key: string): DeviceTarget {
  const slash = key.indexOf("/");
  if (slash < 0) return { key, deviceId: key };
  return { key, deviceId: key.slice(0, slash), childId: key.slice(slash + 1) };
}

/**
 * An iOS host child the device can drive. `resign_due` only warns ("Re-sign due in n days",
 * spec 45.4); `passcode_needed` and `unavailable` block it.
 */
export function isChildUsable(child: Pick<DeviceChild, "state">): boolean {
  return child.state === "ready" || child.state === "resign_due";
}

/** What an agent is called in "Device in use by …" and the owner's consent dialog. */
export function agentDisplayTitle(title: string | null | undefined): string {
  const trimmed = title?.trim();
  return trimmed ? trimmed : "Agent";
}

/** A tool- or RPC-facing failure whose message is shown to the agent or the person as is. */
export class DeviceToolError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "DeviceToolError";
  }
}

export const DEVICE_MESSAGES = {
  declined: "The device owner declined",
  noAnswer: "No answer from the device owner",
  stopped: "The device owner stopped control",
  paused: "The device owner paused control",
  offline: "Device offline",
  userDeclined: "The user declined",
  /** Pause agent on the device page (ADR-0074 §1). */
  pausedByUser: "Paused by the user",
  /** Added to an agent's tool result while the person sent input in the last 5 s. */
  userAlsoControlling: "The user is also controlling this device.",
} as const;
