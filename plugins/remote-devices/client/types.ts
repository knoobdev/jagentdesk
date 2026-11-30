import type { RemoteDevicesResponsePayload } from "@jagentdesk/client/internal/daemon-client";

// App-side names for the Remote devices contract (spec 45, ADR-0072): DTOs from the app RPC schemas
// (`remote_devices.*`) and the device wire types the UI shows or sends.

export type {
  RemoteDeviceActivity,
  RemoteDevicePairingOffer,
  RemoteDeviceTransfer,
  RemoteDeviceView,
} from "@jagentdesk/protocol/remote-devices/rpc-schemas";
export type {
  DeviceFileRoot,
  DeviceInputAction,
  DevicePlatform,
  DevicePolicy,
  DeviceStatus as DeviceStatusReport,
} from "@jagentdesk/protocol/remote-devices/wire";

export type RemoteDeviceFileEntry =
  RemoteDevicesResponsePayload<"remote_devices.files.list.request">["entries"][number];

/** Payload of the `remote_devices.live.frame` push. */
export interface RemoteDeviceLiveFrame {
  key: string;
  streamId: string;
  seq: number;
  width: number;
  height: number;
  sourceWidth: number;
  sourceHeight: number;
  jpegBase64: string;
  /** Device clock at capture (hosts and agents from v0.12.7). */
  capturedAtMs?: number;
  /** Device rate control (ADR-0074 §2); `rttMs` is the device ↔ host ack round trip. */
  stats?: {
    fps?: number;
    targetFps?: number;
    quality?: number;
    maxEdge?: number;
    rttMs?: number;
    captureMs?: number;
    kbps?: number;
  };
}
