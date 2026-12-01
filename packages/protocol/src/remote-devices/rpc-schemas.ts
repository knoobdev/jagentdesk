import { z } from "zod";
import {
  DeviceButtonNameSchema,
  DeviceCapabilitySchema,
  DeviceDisplaySchema,
  DeviceFeaturesSchema,
  DeviceFileRootSchema,
  DeviceInfoSchema,
  DeviceInputActionSchema,
  DevicePolicySchema,
  DeviceScreenSchema,
  DeviceStatusSchema,
  DEVICE_CLIPBOARD_MAX_TEXT,
  DEVICE_VIDEO_KBPS_LIMIT,
  DEVICE_VIDEO_MAX_FPS,
} from "./wire.js";

// App ↔ daemon RPCs of the Remote devices built-in (spec 45, ADR-0072); contract in
// docs/remote-devices.md. Names follow docs/rpc-namespacing.md: `remote_devices.<noun>.<verb>`
// `.request` / `.response`; pushes have no direction suffix. State and error fields are plain
// strings so a newer daemon can add values. Times are epoch milliseconds (`_ms` / `…Ms`).
// The device agent's own wire protocol is in ./wire.ts.

const base = { requestId: z.string(), error: z.string().nullable() };

function request<T extends string, S extends z.ZodRawShape>(type: T, shape: S) {
  return z.object({ type: z.literal(type), requestId: z.string(), ...shape });
}

function response<T extends string, S extends z.ZodRawShape>(type: T, shape: S) {
  return z.object({ type: z.literal(type), payload: z.object({ ...base, ...shape }) });
}

// ── DTOs ────────────────────────────────────────────────────────────────

/** Device rate control for the corner overlay (ADR-0074 §2, ADR-0076 §3). */
export const RemoteDeviceLiveStatsSchema = z.object({
  fps: z.number().optional(),
  targetFps: z.number().optional(),
  quality: z.number().optional(),
  maxEdge: z.number().optional(),
  rttMs: z.number().optional(),
  captureMs: z.number().optional(),
  kbps: z.number().optional(),
  codec: z.string().optional(),
  targetKbps: z.number().optional(),
  encodeMs: z.number().optional(),
  encoder: z.string().optional(),
  hardware: z.boolean().optional(),
});
export type RemoteDeviceLiveStats = z.infer<typeof RemoteDeviceLiveStatsSchema>;

export const RemoteDeviceViewSchema = z.object({
  /** Device id, or `<deviceId>/<childId>` for an iPhone/iPad behind an iOS host. */
  key: z.string(),
  deviceId: z.string(),
  childId: z.string().nullable(),
  name: z.string(),
  platform: z.string(),
  formFactor: z.string(),
  osVersion: z.string(),
  model: z.string().nullable(),
  agentVersion: z.string(),
  online: z.boolean(),
  /** `online`, `offline`, `in_use`, `waiting_for_owner`. */
  state: z.string(),
  inUseBy: z
    .object({
      /** `agent`, or `user` (an older host's Take control). */
      kind: z.string(),
      agentId: z.string().optional(),
      agentTitle: z.string().optional(),
    })
    .nullable(),
  /** Disconnect in the app: offline and refused until Reconnect (ADR-0074 §5). */
  disconnectedByHost: z.boolean().optional(),
  /**
   * The person sent input in the last 5 s ("In use by you", ADR-0082 §1). Hosts up to v0.12.7 set
   * it from Take control instead.
   */
  userControl: z.boolean().optional(),
  /** Pause agent: every `device_*` call of an agent on this target fails with "Paused by the user". */
  agentPaused: z.boolean().optional(),
  lastSeenMs: z.number(),
  pairedAtMs: z.number(),
  policy: DevicePolicySchema,
  capabilities: z.array(DeviceCapabilitySchema),
  fileRoots: z.array(DeviceFileRootSchema),
  screen: DeviceScreenSchema.nullable(),
  status: DeviceStatusSchema.nullable(),
  /**
   * iOS host child: `ready`, `passcode_needed`, `resign_due`, `unavailable`, or the child's
   * `stateDetail` when it has one (`signing_needed`). Older apps show unknown values as text.
   */
  childState: z.string().nullable(),
  resignDueInDays: z.number().nullable(),
  /** Video encoders, cursor, clipboard, pointer and display abilities (ADR-0076). */
  features: DeviceFeaturesSchema.optional(),
  displays: z.array(DeviceDisplaySchema).optional(),
});
export type RemoteDeviceView = z.infer<typeof RemoteDeviceViewSchema>;

export const RemoteDevicePairingOfferSchema = z.object({
  offerId: z.string(),
  /** `waiting`, `comparing`, `completed`, `cancelled`. */
  state: z.string(),
  /** `jagentdesk://device-pair#…`; render as QR and copyable text. */
  link: z.string(),
  /** `ABCD-EFGH`, or null when the relay did not take a code. */
  setupCode: z.string().nullable(),
  expiresAt: z.number(),
  /** The 6 digits to compare with the device, once a device is comparing. */
  code: z.string().optional(),
  device: DeviceInfoSchema.optional(),
  /** Why a `cancelled` offer ended: `expired`, `declined`, `cancelled`, `connection_lost`, … */
  reason: z.string().optional(),
  deviceId: z.string().optional(),
});
export type RemoteDevicePairingOffer = z.infer<typeof RemoteDevicePairingOfferSchema>;

export const RemoteDeviceTransferSchema = z.object({
  transferId: z.string(),
  deviceKey: z.string(),
  /** `push` (to the device) or `pull` (from it). */
  direction: z.string(),
  localPath: z.string(),
  remotePath: z.string(),
  size: z.number(),
  bytesDone: z.number(),
  /** `running`, `waiting` (device offline, resumes), `done`, `failed`, `cancelled`. */
  state: z.string(),
  error: z.string().nullable(),
  resumes: z.number(),
  startedAtMs: z.number(),
  updatedAtMs: z.number(),
});
export type RemoteDeviceTransfer = z.infer<typeof RemoteDeviceTransferSchema>;

export const RemoteDeviceActivitySchema = z.object({
  ts_ms: z.number(),
  device_id: z.string(),
  /** `agent`, `user`, `owner`, `daemon`. */
  actor: z.string(),
  agent_id: z.string().optional(),
  action: z.string(),
  ok: z.boolean(),
  detail: z.string().optional(),
});
export type RemoteDeviceActivity = z.infer<typeof RemoteDeviceActivitySchema>;

export const RemoteDeviceFileEntrySchema = z.object({
  name: z.string(),
  type: z.string(),
  size: z.number(),
  mtimeMs: z.number(),
});

// ── Requests ────────────────────────────────────────────────────────────

const key = z.string().min(1);

export const RemoteDevicesRequestSchemas = [
  request("remote_devices.list.request", {
    query: z.string().optional(),
    platform: z.string().optional(),
    state: z.string().optional(),
  }),
  request("remote_devices.get.request", { key }),
  request("remote_devices.remove.request", { deviceId: z.string().min(1) }),
  request("remote_devices.disconnect.request", { deviceId: z.string().min(1) }),
  /** Lets a device disconnected by the host back in (ADR-0074 §5). Offered when `disconnectedByHost`. */
  request("remote_devices.reconnect.request", { deviceId: z.string().min(1) }),
  request("remote_devices.pairing.begin.request", {}),
  request("remote_devices.pairing.list.request", {}),
  request("remote_devices.pairing.approve.request", {
    offerId: z.string().min(1),
    accepted: z.boolean(),
  }),
  request("remote_devices.pairing.cancel.request", { offerId: z.string().min(1) }),
  request("remote_devices.live.start.request", {
    key,
    /**
     * The grid view uses 0.5; the device page 15. Daemons up to v0.12.6 refuse more than 4: ask for
     * more only when `server_info.features.remoteDevicesLive15` is set.
     */
    maxFps: z.number().positive().max(DEVICE_VIDEO_MAX_FPS).optional(),
    /**
     * Codecs the app can decode, best first (ADR-0076). The daemon picks `h264` when the device has
     * an encoder for it, else JPEG. Absent = `["jpeg"]`. Gate on `remoteDevicesVideo`; JPEG streams
     * stay ≤ 20 fps whatever `maxFps` says.
     */
    codecs: z
      .array(z.enum(["h264", "jpeg"]))
      .max(4)
      .optional(),
    /** H.264 bitrate ceiling in kbit/s (e.g. a "Low bandwidth" choice). */
    maxKbps: z.number().int().min(100).max(DEVICE_VIDEO_KBPS_LIMIT).optional(),
    /** H.264 longest coded edge; absent = the device default (1920, or native if smaller). */
    videoMaxEdge: z.number().int().min(64).optional(),
    /** Draw the device pointer in the app (`remote_devices.live.cursor`). */
    cursor: z.boolean().optional(),
    /** Receive `remote_devices.clipboard.changed` while watching (owner must allow it). */
    clipboard: z.boolean().optional(),
    /** `DeviceDisplay.id` of a multi-display device. */
    display: z.string().min(1).optional(),
  }),
  request("remote_devices.live.stop.request", { key }),
  /** The decoder needs a keyframe (joined late, decode error, gap). Gate on `remoteDevicesVideo`. */
  request("remote_devices.live.keyframe.request", { key, reason: z.string().max(64).optional() }),
  /**
   * Viewer statistics about once a second while an H.264 stream plays; the daemon adds its own
   * queue and forwards them to the device's rate control (`device.live.feedback`).
   */
  request("remote_devices.live.feedback.request", {
    key,
    latencyMs: z.number().nonnegative().optional(),
    rttMs: z.number().nonnegative().optional(),
    decodeMs: z.number().nonnegative().optional(),
    fps: z.number().nonnegative().optional(),
    kbps: z.number().nonnegative().optional(),
    dropped: z.number().int().nonnegative().optional(),
    maxKbps: z.number().int().min(100).max(DEVICE_VIDEO_KBPS_LIMIT).optional(),
  }),
  /** Put text (or a PNG) on the device clipboard. Needs input and the owner's clipboard permission. */
  request("remote_devices.clipboard.set.request", {
    key,
    text: z.string().max(DEVICE_CLIPBOARD_MAX_TEXT).optional(),
    imagePngBase64: z.string().optional(),
  }),
  /** Read the device clipboard. Needs the owner's clipboard permission. */
  request("remote_devices.clipboard.get.request", { key }),
  /**
   * Take control / Give back to agent of apps up to v0.12.7. The person's input is always on now
   * (ADR-0082 §1); the host still answers these.
   */
  // COMPAT(remoteDevicesTakeControl): app button removed in v0.12.8, remove after 2027-06-01.
  request("remote_devices.control.take.request", { key }),
  request("remote_devices.control.give_back.request", { key }),
  /** Pause agent / Resume agent (ADR-0074 §1). Gate on `server_info.features.remoteDevicesCoControl`. */
  request("remote_devices.agent.pause.request", { key }),
  request("remote_devices.agent.resume.request", { key }),
  /** Coordinates in device pixels (`sourceWidth × sourceHeight` of the live frames). */
  request("remote_devices.input.request", {
    key,
    action: DeviceInputActionSchema,
    /**
     * The display the person watches (`DeviceDisplay.id` or `"all"`); absent = the display of the
     * running live view. Hosts up to v0.12.7 drop it and use the live view's display.
     */
    display: z.string().min(1).max(128).optional(),
  }),
  /** System button (Home, Back, Recents, Lock, …) on phones and iOS host children. */
  request("remote_devices.button.request", { key, button: DeviceButtonNameSchema }),
  request("remote_devices.files.list.request", { key, path: z.string().min(1) }),
  request("remote_devices.files.mkdir.request", { key, path: z.string().min(1) }),
  /** `localPath`: a file on the daemon host, e.g. the `path` of `file.upload.response`. */
  request("remote_devices.files.upload.request", {
    key,
    localPath: z.string().min(1),
    remotePath: z.string().min(1),
    overwrite: z.boolean().optional(),
  }),
  /** Pulls to the daemon; fetch the result with `file_download_token_request` on `localPath`. */
  request("remote_devices.files.download.request", { key, remotePath: z.string().min(1) }),
  request("remote_devices.transfers.list.request", { key: z.string().optional() }),
  request("remote_devices.transfers.cancel.request", { transferId: z.string().min(1) }),
  request("remote_devices.shell.open.request", {
    key,
    cols: z.number().int().positive(),
    rows: z.number().int().positive(),
    cwd: z.string().optional(),
  }),
  request("remote_devices.shell.input.request", { shellId: z.string().min(1), data: z.string() }),
  request("remote_devices.shell.resize.request", {
    shellId: z.string().min(1),
    cols: z.number().int().positive(),
    rows: z.number().int().positive(),
  }),
  request("remote_devices.shell.close.request", { shellId: z.string().min(1) }),
  request("remote_devices.activity.list.request", {
    key: z.string().optional(),
    agentId: z.string().optional(),
    limit: z.number().int().positive().max(1000).optional(),
  }),
] as const;

// ── Responses ───────────────────────────────────────────────────────────

export const RemoteDevicesResponseSchemas = [
  response("remote_devices.list.response", { devices: z.array(RemoteDeviceViewSchema) }),
  response("remote_devices.get.response", { device: RemoteDeviceViewSchema.nullable() }),
  response("remote_devices.remove.response", { removed: z.boolean() }),
  response("remote_devices.disconnect.response", {}),
  response("remote_devices.reconnect.response", {}),
  response("remote_devices.pairing.begin.response", {
    offer: RemoteDevicePairingOfferSchema.nullable(),
  }),
  response("remote_devices.pairing.list.response", {
    offers: z.array(RemoteDevicePairingOfferSchema),
  }),
  response("remote_devices.pairing.approve.response", {
    offer: RemoteDevicePairingOfferSchema.nullable(),
  }),
  response("remote_devices.pairing.cancel.response", {}),
  response("remote_devices.live.start.response", {
    streamId: z.string().nullable(),
    /** `h264` or `jpeg` (daemons from v0.12.7). */
    codec: z.string().optional(),
    codecString: z.string().optional(),
    width: z.number().optional(),
    height: z.number().optional(),
  }),
  response("remote_devices.live.stop.response", {}),
  response("remote_devices.live.keyframe.response", {}),
  response("remote_devices.live.feedback.response", {}),
  response("remote_devices.clipboard.set.response", {}),
  response("remote_devices.clipboard.get.response", {
    text: z.string().optional(),
    imagePngBase64: z.string().optional(),
  }),
  response("remote_devices.control.take.response", {}),
  response("remote_devices.control.give_back.response", {}),
  response("remote_devices.agent.pause.response", {}),
  response("remote_devices.agent.resume.response", {}),
  response("remote_devices.input.response", {}),
  response("remote_devices.button.response", {}),
  response("remote_devices.files.list.response", {
    entries: z.array(RemoteDeviceFileEntrySchema),
    truncated: z.boolean(),
  }),
  response("remote_devices.files.mkdir.response", {}),
  response("remote_devices.files.upload.response", {
    transfer: RemoteDeviceTransferSchema.nullable(),
  }),
  response("remote_devices.files.download.response", {
    transfer: RemoteDeviceTransferSchema.nullable(),
  }),
  response("remote_devices.transfers.list.response", {
    transfers: z.array(RemoteDeviceTransferSchema),
  }),
  response("remote_devices.transfers.cancel.response", {}),
  response("remote_devices.shell.open.response", { shellId: z.string().nullable() }),
  response("remote_devices.shell.input.response", {}),
  response("remote_devices.shell.resize.response", {}),
  response("remote_devices.shell.close.response", {}),
  response("remote_devices.activity.list.response", {
    entries: z.array(RemoteDeviceActivitySchema),
  }),
] as const;

// ── Pushes ──────────────────────────────────────────────────────────────

export const RemoteDevicesPushSchemas = [
  /** To every trusted session. `device: null` = removed. */
  z.object({
    type: z.literal("remote_devices.device.changed"),
    payload: z.object({ key: z.string(), device: RemoteDeviceViewSchema.nullable() }),
  }),
  z.object({
    type: z.literal("remote_devices.pairing.changed"),
    payload: z.object({ offer: RemoteDevicePairingOfferSchema }),
  }),
  z.object({
    type: z.literal("remote_devices.transfer.changed"),
    payload: z.object({ transfer: RemoteDeviceTransferSchema }),
  }),
  z.object({
    type: z.literal("remote_devices.activity.appended"),
    payload: z.object({ entry: RemoteDeviceActivitySchema }),
  }),
  /** Only to the session that started the live view. JPEG as base64. */
  z.object({
    type: z.literal("remote_devices.live.frame"),
    payload: z.object({
      key: z.string(),
      streamId: z.string(),
      seq: z.number(),
      width: z.number(),
      height: z.number(),
      sourceWidth: z.number(),
      sourceHeight: z.number(),
      jpegBase64: z.string(),
      /** Device clock at capture (daemons and agents from v0.12.7). */
      capturedAtMs: z.number().optional(),
      /**
       * Device rate control (fps sent in the last second, target fps, JPEG quality, longest edge,
       * ack round trip, kbps) for the corner overlay (ADR-0074 §2).
       */
      stats: RemoteDeviceLiveStatsSchema.optional(),
    }),
  }),
  /**
   * Only to the session that started an H.264 live view (ADR-0076). One access unit, Annex-B, as
   * base64 (`device.live.video` in wire.ts has the rules). Never dropped singly: a daemon that has to
   * skip one skips to the next keyframe.
   */
  z.object({
    type: z.literal("remote_devices.live.video"),
    payload: z.object({
      key: z.string(),
      streamId: z.string(),
      seq: z.number(),
      codec: z.string(),
      keyframe: z.boolean(),
      tsUs: z.number(),
      width: z.number(),
      height: z.number(),
      sourceWidth: z.number(),
      sourceHeight: z.number(),
      codecString: z.string().optional(),
      avcC: z.string().optional(),
      dataBase64: z.string(),
      capturedAtMs: z.number().optional(),
      stats: RemoteDeviceLiveStatsSchema.optional(),
    }),
  }),
  /** Device pointer for the app to draw (ADR-0076 §2); image only when the shape is new. */
  z.object({
    type: z.literal("remote_devices.live.cursor"),
    payload: z.object({
      key: z.string(),
      streamId: z.string(),
      x: z.number(),
      y: z.number(),
      visible: z.boolean(),
      shapeId: z.string().optional(),
      width: z.number().optional(),
      height: z.number().optional(),
      hotX: z.number().optional(),
      hotY: z.number().optional(),
      scale: z.number().optional(),
      imagePngBase64: z.string().optional(),
    }),
  }),
  /** The device clipboard changed while this session watches with `clipboard: true`. */
  z.object({
    type: z.literal("remote_devices.clipboard.changed"),
    payload: z.object({
      key: z.string(),
      text: z.string().optional(),
      imagePngBase64: z.string().optional(),
    }),
  }),
  /** Only to the session that opened the shell. `data` is UTF-8 terminal output. */
  z.object({
    type: z.literal("remote_devices.shell.output"),
    payload: z.object({ shellId: z.string(), offset: z.number(), data: z.string() }),
  }),
  z.object({
    type: z.literal("remote_devices.shell.exited"),
    payload: z.object({ shellId: z.string(), exitCode: z.number().nullable() }),
  }),
] as const;
