// App-side shapes of the Remote devices RPCs (spec 45, ADR-0072). The wire schemas live in
// `@jagentdesk/protocol/remote-devices/rpc-schemas` (devcore); these mirror the fields the UI reads
// so presentational components and pure helpers stay testable without a daemon.

export type DevicePlatform = "windows" | "macos" | "linux" | "android" | "ios";

export interface DevicePolicy {
  mode: "ask" | "unattended";
  allowShell: boolean;
  allowFiles: boolean;
  paused: boolean;
}

export interface DeviceFileRoot {
  id: string;
  path: string;
  label: string;
}

export interface DeviceStatusReport {
  battery?: { level: number; charging: boolean };
  network?: "wifi" | "cellular" | "ethernet" | "unknown";
  locked?: boolean;
}

export interface RemoteDeviceView {
  /** Device id, or `<deviceId>/<childId>` for an iPhone/iPad behind an iOS host. */
  key: string;
  deviceId: string;
  childId: string | null;
  name: string;
  platform: string;
  formFactor: string;
  osVersion: string;
  model: string | null;
  agentVersion: string;
  online: boolean;
  /** `online`, `offline`, `in_use`, `waiting_for_owner`. */
  state: string;
  inUseBy: { kind: string; agentId?: string; agentTitle?: string } | null;
  lastSeenMs: number;
  pairedAtMs: number;
  policy: DevicePolicy;
  capabilities: string[];
  fileRoots: DeviceFileRoot[];
  screen: { width: number; height: number; scale?: number } | null;
  status: DeviceStatusReport | null;
  childState: string | null;
  resignDueInDays: number | null;
}

export interface RemoteDevicePairingOffer {
  offerId: string;
  /** `waiting`, `comparing`, `completed`, `cancelled`. */
  state: string;
  link: string;
  setupCode: string | null;
  expiresAt: number;
  code?: string;
  device?: {
    name: string;
    platform: string;
    formFactor: string;
    osVersion: string;
    arch?: string;
    model?: string;
    agentVersion: string;
  };
  reason?: string;
  deviceId?: string;
}

export interface RemoteDeviceTransfer {
  transferId: string;
  deviceKey: string;
  /** `push` (to the device) or `pull` (from it). */
  direction: string;
  localPath: string;
  remotePath: string;
  size: number;
  bytesDone: number;
  /** `running`, `waiting`, `done`, `failed`, `cancelled`. */
  state: string;
  error: string | null;
  resumes: number;
  startedAtMs: number;
  updatedAtMs: number;
}

export interface RemoteDeviceActivity {
  ts_ms: number;
  device_id: string;
  /** `agent`, `user`, `owner`, `daemon`. */
  actor: string;
  agent_id?: string;
  action: string;
  ok: boolean;
  detail?: string;
}

export interface RemoteDeviceFileEntry {
  name: string;
  type: string;
  size: number;
  mtimeMs: number;
}

export interface RemoteDeviceLiveFrame {
  key: string;
  streamId: string;
  seq: number;
  width: number;
  height: number;
  sourceWidth: number;
  sourceHeight: number;
  jpegBase64: string;
}

export type DeviceInputAction =
  | { kind: "click"; x: number; y: number; button: "left" | "right" | "middle"; count: number }
  | { kind: "move"; x: number; y: number }
  | {
      kind: "drag";
      from: { x: number; y: number };
      to: { x: number; y: number };
      button: "left" | "right" | "middle";
      durationMs: number;
    }
  | { kind: "scroll"; x: number; y: number; dx: number; dy: number }
  | { kind: "type"; text: string }
  | { kind: "key"; keys: string[] }
  | { kind: "tap"; x: number; y: number }
  | { kind: "long_press"; x: number; y: number; durationMs: number }
  | {
      kind: "swipe";
      from: { x: number; y: number };
      to: { x: number; y: number };
      durationMs: number;
    };
