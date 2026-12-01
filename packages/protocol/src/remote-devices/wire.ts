import { z } from "zod";

// Wire contract between a device agent and the daemon (spec 45, ADR-0072).
// Prose, sequences and rules: docs/remote-devices-protocol.md. Everything here travels inside the
// Noise NK channel of the relay (`@jagentdesk/relay/e2ee`); the relay only sees ciphertext.
//
// Text frames carry one JSON message each. Binary frames carry bulk bytes (screenshots, live
// frames, file chunks, shell output) in the envelope of `encodeDeviceBinaryFrame`.
// Requests: `{ type: "<op>.request", requestId, ...params }`; responses: `{ type: "<op>.response",
// payload: { requestId, error, ...result } }` (docs/rpc-namespacing.md). Pushes have no `requestId`.
// Schemas stay pure (no transform/catch/preprocess) and every later field is optional.

// ── Constants ───────────────────────────────────────────────────────────

export const DEVICE_PROTOCOL_VERSION = 1;
/** A device socket's relay `connectionId` starts with this; the relay and daemon route on it. */
export const DEVICE_CONNECTION_ID_PREFIX = "dev_";
/** Largest plaintext message (text or binary) either side sends. Screenshots fit in it. */
export const DEVICE_MAX_MESSAGE_BYTES = 8 * 1024 * 1024;
/** Payload bytes of one `device.file.chunk` frame. */
export const DEVICE_FILE_CHUNK_BYTES = 1024 * 1024;
/** Unacknowledged file bytes a sender may have in flight. */
export const DEVICE_FILE_WINDOW_BYTES = 8 * 1024 * 1024;
export const DEVICE_HEARTBEAT_INTERVAL_MS = 15_000;
/** No frame for this long: the peer is gone; close and (device side) reconnect. */
export const DEVICE_HEARTBEAT_TIMEOUT_MS = 45_000;
/** Longest edge of a screenshot or live frame. */
export const DEVICE_SCREENSHOT_MAX_EDGE = 1280;
/**
 * Highest `maxFps` of `device.live.start` (ADR-0074 §2). Daemons up to v0.12.6 ask for ≤ 4 and
 * agents up to v0.12.6 cap any request at 4.
 */
export const DEVICE_LIVE_MAX_FPS = 20;
/** What the device page asks for while a person watches (ADR-0074 §2). */
export const DEVICE_LIVE_TARGET_FPS = 15;
/**
 * Unacknowledged live frames every agent may have in flight. Agents from v0.12.7 widen the window
 * with the measured round trip (up to 8) and shrink quality and size before the frame rate.
 */
export const DEVICE_LIVE_MAX_UNACKED_FRAMES = 2;
/**
 * Highest `maxFps` of a `device.live.start` with `codec: "h264"` (ADR-0076 §1). JPEG streams stay
 * at `DEVICE_LIVE_MAX_FPS` even when the daemon asks for more.
 */
export const DEVICE_VIDEO_MAX_FPS = 60;
/** What the device page asks for in H.264 (ADR-0076 §1). */
export const DEVICE_VIDEO_TARGET_FPS = 30;
/** Longest coded edge of an H.264 stream (`videoMaxEdge`). */
export const DEVICE_VIDEO_MAX_EDGE = 3840;
/** Longest coded edge the device uses when `videoMaxEdge` is absent. */
export const DEVICE_VIDEO_DEFAULT_MAX_EDGE = 1920;
/** Bitrate range of an H.264 stream in kbit/s (ADR-0076 §1); the device adapts inside it. */
export const DEVICE_VIDEO_MIN_KBPS = 500;
export const DEVICE_VIDEO_MAX_KBPS = 8000;
/** Hard ceiling for `maxKbps` on the wire (a LAN viewer may allow more than the default range). */
export const DEVICE_VIDEO_KBPS_LIMIT = 50_000;
/** The device sends an IDR at least this often, besides subscribe and `device.live.keyframe`. */
export const DEVICE_VIDEO_KEYFRAME_INTERVAL_MS = 4000;
/** Largest clipboard text either side sends, in UTF-16 code units. */
export const DEVICE_CLIPBOARD_MAX_TEXT = 1_000_000;
/** Largest clipboard image (PNG bytes before base64) either side sends. */
export const DEVICE_CLIPBOARD_MAX_IMAGE_BYTES = 4 * 1024 * 1024;
/** How long the daemon waits for the owner's answer to `device.session.request`. */
export const DEVICE_CONSENT_TIMEOUT_MS = 120_000;
/** A lease with no device tool call for this long is released. */
export const DEVICE_LEASE_IDLE_MS = 120_000;
/** Pairing offers (link, QR, setup code) expire after this. */
export const DEVICE_PAIRING_OFFER_TTL_MS = 10 * 60_000;
/** Output the device keeps per shell for `device.shell.read` after a reconnect. */
export const DEVICE_SHELL_OUTPUT_RETAINED_BYTES = 4 * 1024 * 1024;
/** Signed by the device key in `device.hello`: `${context}:${serverId}:${nonce}` (UTF-8). */
export const DEVICE_AUTH_SIGNATURE_CONTEXT = "jagentdesk-device-auth-v1";
export const DEVICE_PAIRING_LINK_PREFIX = "jagentdesk://device-pair#";

/** WebSocket close codes on the device socket (after the Noise handshake). */
export const DEVICE_CLOSE_REJECTED = 4001;
export const DEVICE_CLOSE_REPLACED = 4002;
export const DEVICE_CLOSE_REMOVED = 4003;
export const DEVICE_CLOSE_HEARTBEAT_TIMEOUT = 4004;
export const DEVICE_CLOSE_PROTOCOL_ERROR = 4005;
export const DEVICE_CLOSE_DISABLED = 4006;

// ── Shared DTOs ─────────────────────────────────────────────────────────

const requestId = z.string().min(1).max(128);
const id = z.string().min(1).max(128);
/** A child device of an iOS host; absent = the device itself. */
const target = z.string().min(1).max(128).optional();

export const DeviceErrorCodeSchema = z.enum([
  "bad_request",
  "not_supported",
  "not_permitted",
  "no_session",
  "not_found",
  "exists",
  "io_error",
  "no_space",
  "checksum_mismatch",
  "busy",
  "screen_unavailable",
  "timeout",
  "cancelled",
  "internal",
]);
export type DeviceErrorCode = z.infer<typeof DeviceErrorCodeSchema>;
/** `code` is a plain string on the wire so a newer agent can add one; readers map the known ones. */
export const DeviceErrorSchema = z.object({ code: z.string(), message: z.string() });
export type DeviceError = z.infer<typeof DeviceErrorSchema>;

export const DevicePlatformSchema = z.enum(["windows", "macos", "linux", "android", "ios"]);
export type DevicePlatform = z.infer<typeof DevicePlatformSchema>;
export const DeviceFormFactorSchema = z.enum(["desktop", "phone", "tablet"]);
export type DeviceFormFactor = z.infer<typeof DeviceFormFactorSchema>;

export const DeviceCapabilitySchema = z.enum([
  "screen", // device.screenshot
  "live", // device.live.*
  "input", // mouse + keyboard actions
  "touch", // tap / swipe / long_press
  "a11y_tree", // device.ui_tree
  "open", // device.open
  "buttons", // device.button
  "wait_for", // device.wait_for
  "shell", // device.shell.*
  "files", // device.file.*
  "ios_host", // has `children`
]);
export type DeviceCapability = z.infer<typeof DeviceCapabilitySchema>;

export const DeviceInfoSchema = z.object({
  /** Owner-chosen device name. */
  name: z.string().min(1).max(64),
  platform: DevicePlatformSchema,
  formFactor: DeviceFormFactorSchema,
  osVersion: z.string().max(64),
  arch: z.string().max(32).optional(),
  model: z.string().max(64).optional(),
  /** Device agent version (release semver). */
  agentVersion: z.string().max(32),
});
export type DeviceInfo = z.infer<typeof DeviceInfoSchema>;

export const DeviceScreenSchema = z.object({
  /** Physical pixels of the controlled display; input coordinates use this space. */
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  /** Device pixel ratio (informational). */
  scale: z.number().positive().optional(),
});
export type DeviceScreen = z.infer<typeof DeviceScreenSchema>;

export const DeviceConsentModeSchema = z.enum(["ask", "unattended"]);
export type DeviceConsentMode = z.infer<typeof DeviceConsentModeSchema>;
/** The owner's settings on the device. Only the device changes them. */
export const DevicePolicySchema = z.object({
  mode: DeviceConsentModeSchema,
  allowShell: z.boolean(),
  allowFiles: z.boolean(),
  /** "Pause control": every session request is refused with `paused`. */
  paused: z.boolean(),
  /**
   * Clipboard sharing with the host (ADR-0076 §2). Absent = off. Reading needs a `screen` session,
   * writing an `input` session; older agents never share the clipboard.
   */
  allowClipboard: z.boolean().optional(),
});
export type DevicePolicy = z.infer<typeof DevicePolicySchema>;

export const DeviceFileRootSchema = z.object({
  id: id,
  /** Absolute path on the device, in the device's own path syntax. */
  path: z.string().min(1).max(4096),
  label: z.string().max(64),
});
export type DeviceFileRoot = z.infer<typeof DeviceFileRootSchema>;

export const DeviceStatusSchema = z.object({
  battery: z.object({ level: z.number().min(0).max(100), charging: z.boolean() }).optional(),
  network: z.enum(["wifi", "cellular", "ethernet", "unknown"]).optional(),
  /** Screen locked: screenshots fail with `screen_unavailable`. */
  locked: z.boolean().optional(),
});
export type DeviceStatus = z.infer<typeof DeviceStatusSchema>;

export const DeviceChildStateSchema = z.enum([
  "ready",
  "passcode_needed",
  "resign_due",
  "unavailable",
]);
export const DeviceChildSchema = z.object({
  childId: id,
  name: z.string().min(1).max(64),
  platform: DevicePlatformSchema,
  formFactor: DeviceFormFactorSchema,
  osVersion: z.string().max(64),
  model: z.string().max(64).optional(),
  state: DeviceChildStateSchema,
  /**
   * Finer reason for an `unavailable` child, for daemons that know it: `signing_needed` (iOS ≤ 26
   * with WebDriverAgent not signed yet). A plain string so agents can add reasons; daemons that do
   * not know this field drop it and show `state`.
   */
  stateDetail: z.string().max(64).optional(),
  /** iOS 17–26: days until the WebDriverAgent signature expires. */
  resignDueInDays: z.number().int().optional(),
  screen: DeviceScreenSchema.optional(),
  capabilities: z.array(DeviceCapabilitySchema),
});
export type DeviceChild = z.infer<typeof DeviceChildSchema>;

/**
 * One H.264 (or later) encoder the device can run for live view (ADR-0076). `codec` and `api` are
 * plain strings so a newer agent can announce more without breaking older daemons.
 */
export const DeviceVideoEncoderSchema = z.object({
  /** `h264`. */
  codec: z.string().max(32),
  /** `mediafoundation`, `videotoolbox`, `vaapi`, `openh264`, `mediacodec`. */
  api: z.string().max(32),
  /** Runs on a hardware encoder (GPU / SoC), as far as the OS says. */
  hardware: z.boolean(),
  /** Profiles it emits: `baseline`, `constrained_baseline`, `main`, `high`. */
  profiles: z.array(z.string().max(32)).max(8).optional(),
  maxWidth: z.number().int().positive().optional(),
  maxHeight: z.number().int().positive().optional(),
  maxFps: z.number().positive().optional(),
});
export type DeviceVideoEncoder = z.infer<typeof DeviceVideoEncoderSchema>;

/**
 * Optional abilities beyond `capabilities` (ADR-0076). They live here and not in `capabilities`
 * because daemons up to v0.12.6 refuse a hello whose `capabilities` holds an unknown value.
 */
export const DeviceFeaturesSchema = z.object({
  /** H.264 encoders, best first. Absent or empty: live view is JPEG only. */
  videoEncoders: z.array(DeviceVideoEncoderSchema).max(8).optional(),
  /** Sends `device.live.cursor` (position + image) and leaves the pointer out of video frames. */
  cursor: z.boolean().optional(),
  /** Reads and writes text on the clipboard (`device.clipboard.*`). */
  clipboardText: z.boolean().optional(),
  /** Reads and writes PNG images on the clipboard. */
  clipboardImage: z.boolean().optional(),
  /** `device.input` kinds `button_down` / `button_up` (hold a button while moving: drag-select). */
  pointerButtons: z.boolean().optional(),
  /** `scroll` with `unit: "pixel"` (smooth trackpad scrolling). */
  pixelScroll: z.boolean().optional(),
  /** `display` on `device.live.start`, `device.screenshot` and `device.input`. */
  displays: z.boolean().optional(),
  /**
   * `display: "all"` (ADR-0082): every monitor in one picture at its `x`/`y`, from the top-left of
   * their union; input points use the same pixels and reach the monitor under them.
   */
  allDisplays: z.boolean().optional(),
});
export type DeviceFeatures = z.infer<typeof DeviceFeaturesSchema>;

/** One monitor of a multi-display desktop. Pixels; `x`/`y` place it on the virtual desktop. */
export const DeviceDisplaySchema = z.object({
  id: z.string().min(1).max(128),
  name: z.string().max(128).optional(),
  x: z.number().int(),
  y: z.number().int(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  scale: z.number().positive().optional(),
  primary: z.boolean().optional(),
});
export type DeviceDisplay = z.infer<typeof DeviceDisplaySchema>;

export const DeviceRectSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number().nonnegative(),
  height: z.number().nonnegative(),
});
export type DeviceRect = z.infer<typeof DeviceRectSchema>;
const point = z.object({ x: z.number(), y: z.number() });

// ── Pairing (docs/remote-devices-protocol.md § Pairing) ─────────────────

/** Base64url JSON after `DEVICE_PAIRING_LINK_PREFIX`; shown as QR and copyable text. No secrets. */
export const DevicePairingOfferSchema = z.object({
  v: z.literal(1),
  serverId: z.string().min(1),
  /** Daemon static X25519 key (Noise NK responder key), base64. */
  daemonPublicKeyB64: z.string().min(1),
  relay: z.object({ endpoint: z.string().min(1), useTls: z.boolean().optional() }),
  /** Daemon ephemeral X25519 key for this offer, base64url; also the offer id. */
  pk: z.string().min(1),
  expiresAt: z.number().int(),
  hostName: z.string().max(128).optional(),
});
export type DevicePairingOffer = z.infer<typeof DevicePairingOfferSchema>;

export const DevicePairHelloSchema = z.object({
  type: z.literal("device.pair.hello"),
  protocolVersion: z.number().int(),
  /** Offer `pk`. */
  pk: z.string().min(1),
  /** Device ephemeral X25519 key, base64url. */
  pkClient: z.string().min(1),
  /** 32 random bytes, base64url. */
  nonceClient: z.string().min(1),
  /** Device long-term Ed25519 public key, base64url (32 bytes). */
  publicKey: z.string().min(1),
  info: DeviceInfoSchema,
  policy: DevicePolicySchema,
});
export const DevicePairChallengeSchema = z.object({
  type: z.literal("device.pair.challenge"),
  pk: z.string(),
  nonceHost: z.string(),
});
export const DevicePairConfirmSchema = z.object({
  type: z.literal("device.pair.confirm"),
  pk: z.string(),
  accepted: z.boolean(),
});
export const DevicePairResultSchema = z.object({
  type: z.literal("device.pair.result"),
  ok: z.boolean(),
  deviceId: z.string().optional(),
  /** `expired`, `declined` (app), `cancelled` (device), `in_use`, `bad_key`, `unknown_offer`. */
  reason: z.string().optional(),
});

// ── Session admission ───────────────────────────────────────────────────

export const DeviceChallengeSchema = z.object({
  type: z.literal("device.challenge"),
  protocolVersion: z.number().int(),
  serverId: z.string(),
  /** 32 random bytes, base64url; single use. */
  nonce: z.string(),
});
export const DeviceHelloSchema = z.object({
  type: z.literal("device.hello"),
  protocolVersion: z.number().int(),
  deviceId: id,
  publicKey: z.string().min(1),
  /** Ed25519 over `${DEVICE_AUTH_SIGNATURE_CONTEXT}:${serverId}:${nonce}`, base64url. */
  signature: z.string().min(1),
  info: DeviceInfoSchema,
  screen: DeviceScreenSchema.optional(),
  capabilities: z.array(DeviceCapabilitySchema),
  policy: DevicePolicySchema,
  fileRoots: z.array(DeviceFileRootSchema),
  children: z.array(DeviceChildSchema).optional(),
  status: DeviceStatusSchema.optional(),
  /** Video encoders, cursor, clipboard, pointer and display abilities (agents from v0.12.7). */
  features: DeviceFeaturesSchema.optional(),
  /** Monitors when there is more than one; `screen` stays the one input goes to by default. */
  displays: z.array(DeviceDisplaySchema).max(16).optional(),
});
export type DeviceHello = z.infer<typeof DeviceHelloSchema>;
export const DeviceWelcomeSchema = z.object({
  type: z.literal("device.welcome"),
  deviceId: id,
  serverId: z.string(),
  hostName: z.string(),
  heartbeatIntervalMs: z.number().int().positive(),
  limits: z.object({
    maxMessageBytes: z.number().int().positive(),
    fileChunkBytes: z.number().int().positive(),
    fileWindowBytes: z.number().int().positive(),
  }),
});
export const DeviceRejectedSchema = z.object({
  type: z.literal("device.rejected"),
  /**
   * `not_paired`, `removed`, `bad_signature`, `protocol_version`, `disabled`, `host_disconnected`.
   * `host_disconnected` (ADR-0074 §5): the person pressed Disconnect. During admission the daemon
   * keeps the socket open without serving it; the device stops reconnecting, shows "Disconnected by
   * {{host}}", and waits for `device.welcome` (host pressed Reconnect) or sends `device.reconnect`
   * (owner pressed Reconnect).
   */
  reason: z.string(),
  message: z.string(),
});
/** Device → daemon on a socket parked with `host_disconnected`: the owner pressed Reconnect. */
export const DeviceReconnectSchema = z.object({ type: z.literal("device.reconnect") });
export const DevicePingSchema = z.object({ type: z.literal("device.ping"), ts: z.number() });
export const DevicePongSchema = z.object({ type: z.literal("device.pong"), ts: z.number() });
/** Device → daemon: any hello field changed (owner edited policy, screen resized, iPhone plugged in). */
export const DeviceUpdateSchema = z.object({
  type: z.literal("device.update"),
  info: DeviceInfoSchema.optional(),
  screen: DeviceScreenSchema.optional(),
  capabilities: z.array(DeviceCapabilitySchema).optional(),
  policy: DevicePolicySchema.optional(),
  fileRoots: z.array(DeviceFileRootSchema).optional(),
  children: z.array(DeviceChildSchema).optional(),
  status: DeviceStatusSchema.optional(),
  features: DeviceFeaturesSchema.optional(),
  displays: z.array(DeviceDisplaySchema).max(16).optional(),
});

// ── Control sessions (consent, owner Stop) ──────────────────────────────

export const DeviceScopeSchema = z.enum(["screen", "input", "shell", "files"]);
export type DeviceScope = z.infer<typeof DeviceScopeSchema>;
export const DeviceRequesterSchema = z.object({
  /** Daemon host name. */
  host: z.string().max(128),
  /** Agent holding the lease; absent when the person in the app asked (live view, Take control). */
  agentId: z.string().optional(),
  agentTitle: z.string().max(200).optional(),
});
export const DeviceSessionRequestSchema = z.object({
  type: z.literal("device.session.request"),
  sessionId: id,
  target,
  requester: DeviceRequesterSchema,
  scopes: z.array(DeviceScopeSchema),
  /** The daemon gives up after this; the dialog should close then. */
  timeoutMs: z.number().int().positive(),
});
export const DeviceSessionResponseSchema = z.object({
  type: z.literal("device.session.response"),
  sessionId: id,
  granted: z.boolean(),
  /** Granted subset (owner may untick shell/files). */
  scopes: z.array(DeviceScopeSchema).optional(),
  /** `declined`, `timeout`, `paused`, `not_permitted`. */
  reason: z.string().optional(),
});
/** Daemon → device: the session is over; hide the "being controlled" indicator. */
export const DeviceSessionEndSchema = z.object({
  type: z.literal("device.session.end"),
  sessionId: id,
  /** `released`, `idle`, `removed`, `daemon_stopping`, `superseded`. */
  reason: z.string(),
});
/** Device → daemon: the owner pressed Stop (or Pause). Every later request in it fails. */
export const DeviceSessionStoppedSchema = z.object({
  type: z.literal("device.session.stopped"),
  /** null = every session on this device. */
  sessionId: z.string().nullable(),
  reason: z.enum(["owner_stop", "paused"]),
});
/** Device → daemon: owner-side events for the daemon's audit log. Never screen or file content. */
export const DeviceAuditSchema = z.object({
  type: z.literal("device.audit"),
  tsMs: z.number().int(),
  action: z.string().max(64),
  detail: z.string().max(500).optional(),
});

// ── Commands: daemon → device requests ──────────────────────────────────

function req<T extends string, S extends z.ZodRawShape>(type: T, extra: S) {
  return z.object({ type: z.literal(type), requestId, sessionId: id, target, ...extra });
}
function resp<T extends string, S extends z.ZodRawShape>(type: T, extra: S) {
  return z.object({
    type: z.literal(type),
    payload: z.object({ requestId, error: DeviceErrorSchema.nullable(), ...extra }),
  });
}

export const DeviceMouseButtonSchema = z.enum(["left", "right", "middle"]);
/**
 * Coordinates are device screen pixels (`DeviceScreen`, or the chosen display's pixels when the
 * request has `display`); the daemon maps from scaled screenshots.
 */
export const DeviceInputActionSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("click"),
    x: z.number(),
    y: z.number(),
    button: DeviceMouseButtonSchema,
    count: z.number().int().min(1).max(3),
  }),
  z.object({ kind: z.literal("move"), x: z.number(), y: z.number() }),
  z.object({
    kind: z.literal("drag"),
    from: point,
    to: point,
    button: DeviceMouseButtonSchema,
    durationMs: z.number().int().min(0).max(10_000),
  }),
  /**
   * Positive dy scrolls down, positive dx scrolls right. Wheel notches (fractions allowed), or
   * pixels with `unit: "pixel"` when the device has `features.pixelScroll`.
   */
  z.object({
    kind: z.literal("scroll"),
    x: z.number(),
    y: z.number(),
    dx: z.number(),
    dy: z.number(),
    unit: z.enum(["notch", "pixel"]).optional(),
  }),
  z.object({ kind: z.literal("type"), text: z.string().max(10_000) }),
  /** Each entry is one chord, keys joined by "+": `ctrl+s`, `cmd+shift+t`, `enter`. */
  z.object({ kind: z.literal("key"), keys: z.array(z.string().min(1).max(64)).min(1).max(50) }),
  z.object({ kind: z.literal("tap"), x: z.number(), y: z.number() }),
  z.object({
    kind: z.literal("long_press"),
    x: z.number(),
    y: z.number(),
    durationMs: z.number().int().min(100).max(10_000),
  }),
  z.object({
    kind: z.literal("swipe"),
    from: point,
    to: point,
    durationMs: z.number().int().min(0).max(10_000),
  }),
  /**
   * Press / release one mouse button at a point, for a person dragging (ADR-0076 §2). Only to
   * devices with `features.pointerButtons`. A device releases held buttons when the session ends.
   */
  z.object({
    kind: z.literal("button_down"),
    x: z.number(),
    y: z.number(),
    button: DeviceMouseButtonSchema,
  }),
  z.object({
    kind: z.literal("button_up"),
    x: z.number(),
    y: z.number(),
    button: DeviceMouseButtonSchema,
  }),
]);
export type DeviceInputAction = z.infer<typeof DeviceInputActionSchema>;

export const DeviceButtonNameSchema = z.enum([
  "home",
  "back",
  "recents",
  "lock",
  "power",
  "volume_up",
  "volume_down",
]);

export const DeviceUiNodeSchema = z.object({
  id: id,
  parentId: z.string().nullable(),
  depth: z.number().int().nonnegative(),
  role: z.string().max(64),
  text: z.string().max(2000).optional(),
  label: z.string().max(2000).optional(),
  value: z.string().max(2000).optional(),
  /** Device screen pixels. */
  bounds: DeviceRectSchema,
  enabled: z.boolean().optional(),
  focused: z.boolean().optional(),
  clickable: z.boolean().optional(),
  scrollable: z.boolean().optional(),
  /** Android package / desktop app name owning the node. */
  app: z.string().max(200).optional(),
});
export type DeviceUiNode = z.infer<typeof DeviceUiNodeSchema>;

export const DeviceFileEntrySchema = z.object({
  name: z.string(),
  type: z.enum(["file", "dir", "symlink", "other"]),
  size: z.number().int().nonnegative(),
  mtimeMs: z.number(),
});
export type DeviceFileEntry = z.infer<typeof DeviceFileEntrySchema>;

const sha256Hex = z.string().regex(/^[0-9a-f]{64}$/);

export const DeviceShellInfoSchema = z.object({
  shellId: id,
  command: z.string(),
  running: z.boolean(),
  exitCode: z.number().int().nullable(),
  outputBytes: z.number().int().nonnegative(),
  startedAtMs: z.number(),
});
export type DeviceShellInfo = z.infer<typeof DeviceShellInfoSchema>;

export const DeviceRequestSchemas = [
  /** Answered by a binary `device.screenshot.response` frame (JSON response only on error). */
  req("device.screenshot.request", {
    /** Longest edge of the returned JPEG; ≤ DEVICE_SCREENSHOT_MAX_EDGE. */
    maxEdge: z.number().int().min(64).max(DEVICE_SCREENSHOT_MAX_EDGE),
    /** Crop in device pixels before scaling. */
    region: DeviceRectSchema.optional(),
    quality: z.number().int().min(10).max(95),
    /** `DeviceDisplay.id`; absent = `screen`. Only with `features.displays`. */
    display: z.string().min(1).max(128).optional(),
  }),
  req("device.input.request", {
    action: DeviceInputActionSchema,
    display: z.string().min(1).max(128).optional(),
  }),
  req("device.ui_tree.request", {
    /** Case-insensitive substring over text/label/value; absent = whole tree. */
    filter: z.string().max(200).optional(),
    maxNodes: z.number().int().min(1).max(5000),
    /** Bounds relative to this `DeviceDisplay.id` (or `"all"`); absent = `screen`. */
    display: z.string().min(1).max(128).optional(),
  }),
  req("device.open.request", {
    app: z.string().max(500).optional(),
    url: z.string().max(4096).optional(),
  }),
  req("device.button.request", { button: DeviceButtonNameSchema }),
  req("device.wait_for.request", {
    text: z.string().min(1).max(200),
    timeoutMs: z.number().int().min(0).max(120_000),
  }),
  req("device.shell.start.request", {
    shellId: id,
    command: z.string().min(1).max(100_000),
    cwd: z.string().max(4096).optional(),
    env: z.record(z.string(), z.string()).optional(),
    /** Present = interactive terminal in a pty. */
    pty: z
      .object({ cols: z.number().int().positive(), rows: z.number().int().positive() })
      .optional(),
  }),
  req("device.shell.input.request", { shellId: id, data: z.string().max(1_000_000) }),
  req("device.shell.resize.request", {
    shellId: id,
    cols: z.number().int().positive(),
    rows: z.number().int().positive(),
  }),
  req("device.shell.kill.request", {
    shellId: id,
    signal: z.enum(["SIGINT", "SIGTERM", "SIGKILL"]),
  }),
  /** Answered by a binary `device.shell.read.response` frame (JSON response only on error). */
  req("device.shell.read.request", {
    shellId: id,
    offset: z.number().int().nonnegative(),
    limit: z.number().int().min(1).max(DEVICE_FILE_CHUNK_BYTES),
  }),
  req("device.shell.list.request", {}),
  req("device.file.list.request", { path: z.string().min(1).max(4096) }),
  req("device.file.stat.request", { path: z.string().min(1).max(4096) }),
  req("device.file.mkdir.request", { path: z.string().min(1).max(4096) }),
  req("device.file.push.begin.request", {
    transferId: id,
    path: z.string().min(1).max(4096),
    size: z.number().int().nonnegative(),
    sha256: sha256Hex,
    overwrite: z.boolean(),
  }),
  req("device.file.push.commit.request", { transferId: id }),
  req("device.file.pull.begin.request", {
    transferId: id,
    path: z.string().min(1).max(4096),
    offset: z.number().int().nonnegative(),
  }),
  req("device.file.cancel.request", { transferId: id }),
  /**
   * Starts (or with a known `streamId`, retunes) a live stream. The daemon asks for `codec: "h264"`
   * only when the device lists an H.264 encoder in `features.videoEncoders`; the device may still
   * answer `codec: "jpeg"` (encoder failed to start) and then streams JPEG with `maxEdge`/`quality`.
   */
  req("device.live.start.request", {
    streamId: id,
    /** JPEG: ≤ DEVICE_LIVE_MAX_FPS. H.264: ≤ DEVICE_VIDEO_MAX_FPS. */
    maxFps: z.number().min(0.1).max(DEVICE_VIDEO_MAX_FPS),
    /** JPEG longest edge. */
    maxEdge: z.number().int().min(64).max(DEVICE_SCREENSHOT_MAX_EDGE),
    /** JPEG quality. */
    quality: z.number().int().min(10).max(95),
    /** Absent = `jpeg` (agents without `features.videoEncoders`). */
    codec: z.enum(["h264", "jpeg"]).optional(),
    /** H.264 bitrate bounds in kbit/s; the device adapts inside them. */
    minKbps: z.number().int().min(100).max(DEVICE_VIDEO_KBPS_LIMIT).optional(),
    maxKbps: z.number().int().min(100).max(DEVICE_VIDEO_KBPS_LIMIT).optional(),
    /** H.264 longest coded edge; absent = DEVICE_VIDEO_DEFAULT_MAX_EDGE (native if smaller). */
    videoMaxEdge: z.number().int().min(64).max(DEVICE_VIDEO_MAX_EDGE).optional(),
    /** Send `device.live.cursor` and leave the pointer out of frames (`features.cursor`). */
    cursor: z.boolean().optional(),
    /** Send `device.clipboard.changed` while this stream runs (`policy.allowClipboard`). */
    clipboard: z.boolean().optional(),
    /** `DeviceDisplay.id`; absent = `screen`. */
    display: z.string().min(1).max(128).optional(),
  }),
  req("device.live.stop.request", { streamId: id }),
  /** Owner must allow it (`policy.allowClipboard`) and the session must have `input`. */
  req("device.clipboard.set.request", {
    text: z.string().max(DEVICE_CLIPBOARD_MAX_TEXT).optional(),
    /** PNG, base64; only with `features.clipboardImage`. */
    imagePngBase64: z.string().optional(),
  }),
  /** Owner must allow it (`policy.allowClipboard`) and the session must have `screen`. */
  req("device.clipboard.get.request", {}),
] as const;

export const DeviceResponseSchemas = [
  resp("device.screenshot.response", {}),
  resp("device.input.response", {}),
  resp("device.ui_tree.response", {
    nodes: z.array(DeviceUiNodeSchema).optional(),
    truncated: z.boolean().optional(),
    screen: DeviceScreenSchema.optional(),
  }),
  resp("device.open.response", {}),
  resp("device.button.response", {}),
  resp("device.wait_for.response", {
    found: z.boolean().optional(),
    node: DeviceUiNodeSchema.optional(),
  }),
  resp("device.shell.start.response", { pid: z.number().int().optional() }),
  resp("device.shell.input.response", {}),
  resp("device.shell.resize.response", {}),
  resp("device.shell.kill.response", {}),
  resp("device.shell.read.response", {}),
  resp("device.shell.list.response", { shells: z.array(DeviceShellInfoSchema).optional() }),
  resp("device.file.list.response", {
    entries: z.array(DeviceFileEntrySchema).optional(),
    truncated: z.boolean().optional(),
  }),
  resp("device.file.stat.response", {
    exists: z.boolean().optional(),
    entry: DeviceFileEntrySchema.optional(),
  }),
  resp("device.file.mkdir.response", {}),
  /** `offset` = bytes the device already holds for this transferId (resume point). */
  resp("device.file.push.begin.response", { offset: z.number().int().nonnegative().optional() }),
  resp("device.file.push.commit.response", {
    size: z.number().int().optional(),
    sha256: sha256Hex.optional(),
  }),
  resp("device.file.pull.begin.response", {
    size: z.number().int().nonnegative().optional(),
    sha256: sha256Hex.optional(),
    mtimeMs: z.number().optional(),
  }),
  resp("device.file.cancel.response", {}),
  resp("device.live.start.response", {
    /** What the device streams (agents from v0.12.7; absent = `jpeg`). */
    codec: z.string().optional(),
    /** RFC 6381 codec string of the first keyframe, e.g. `avc1.42E01F`. */
    codecString: z.string().max(64).optional(),
    /** `DeviceVideoEncoder.api` in use, and whether it runs on hardware. */
    encoder: z.string().max(32).optional(),
    hardware: z.boolean().optional(),
    /** Coded size of the video. */
    width: z.number().int().positive().optional(),
    height: z.number().int().positive().optional(),
  }),
  resp("device.live.stop.response", {}),
  resp("device.clipboard.set.response", {}),
  resp("device.clipboard.get.response", {
    text: z.string().max(DEVICE_CLIPBOARD_MAX_TEXT).optional(),
    imagePngBase64: z.string().optional(),
  }),
] as const;

// ── Pushes ──────────────────────────────────────────────────────────────

/** Device → daemon: bytes of a push transfer are on disk up to `offset`. */
export const DeviceFilePushAckSchema = z.object({
  type: z.literal("device.file.push.ack"),
  transferId: id,
  offset: z.number().int().nonnegative(),
});
/** Daemon → device: bytes of a pull transfer are on disk up to `offset`. */
export const DeviceFilePullAckSchema = z.object({
  type: z.literal("device.file.pull.ack"),
  transferId: id,
  offset: z.number().int().nonnegative(),
});
/** Device → daemon: the last chunk of a pull transfer has been sent. */
export const DeviceFilePullDoneSchema = z.object({
  type: z.literal("device.file.pull.done"),
  transferId: id,
  size: z.number().int().nonnegative(),
});
export const DeviceShellExitedSchema = z.object({
  type: z.literal("device.shell.exited"),
  shellId: id,
  exitCode: z.number().int().nullable(),
  signal: z.string().nullable(),
  outputBytes: z.number().int().nonnegative(),
});
/** Daemon → device: live frame `seq` arrived; the device may send more. */
export const DeviceLiveAckSchema = z.object({
  type: z.literal("device.live.ack"),
  streamId: id,
  seq: z.number().int().nonnegative(),
});

/**
 * Daemon → device: send an IDR as soon as possible (a viewer joined, a decoder failed, or a hop
 * dropped a packet). The device coalesces requests that arrive within one frame interval.
 */
export const DeviceLiveKeyframeSchema = z.object({
  type: z.literal("device.live.keyframe"),
  streamId: id,
  /** `subscribe`, `decode_error`, `dropped`, `resize`. Informational. */
  reason: z.string().max(64).optional(),
});
/**
 * Daemon → device: how the viewer is doing, about once a second (ADR-0076 §1). The device folds it
 * into its bitrate / frame-rate control; every field is optional.
 */
export const DeviceLiveFeedbackSchema = z.object({
  type: z.literal("device.live.feedback"),
  streamId: id,
  /** Device capture → app render, as the app measures it (device clock skew removed). */
  latencyMs: z.number().nonnegative().optional(),
  /** App ↔ daemon round trip. */
  rttMs: z.number().nonnegative().optional(),
  /** Mean decode time per frame in the app. */
  decodeMs: z.number().nonnegative().optional(),
  /** Frames the app rendered in the last second. */
  fps: z.number().nonnegative().optional(),
  /** Kilobits the app received in the last second. */
  kbps: z.number().nonnegative().optional(),
  /** Frames dropped (late, decoder queue full, skipped until a keyframe) since the last feedback. */
  dropped: z.number().int().nonnegative().optional(),
  /** Bytes waiting to reach the app on the daemon's side. */
  queuedBytes: z.number().int().nonnegative().optional(),
  /** The viewer's own bitrate ceiling (e.g. the person picked "Low bandwidth"). */
  maxKbps: z.number().int().min(100).max(DEVICE_VIDEO_KBPS_LIMIT).optional(),
});
/**
 * Device → daemon: the clipboard changed on the device while a stream with `clipboard: true` runs.
 * Never sent when the owner has not allowed clipboard sharing.
 */
export const DeviceClipboardChangedSchema = z.object({
  type: z.literal("device.clipboard.changed"),
  streamId: id,
  text: z.string().max(DEVICE_CLIPBOARD_MAX_TEXT).optional(),
  imagePngBase64: z.string().optional(),
});

// ── Binary frame headers ────────────────────────────────────────────────

/**
 * Live view rate control on the device (ADR-0074 §2): frames sent in the last second, the rate it
 * aims at now, the JPEG quality and longest edge in use, the smoothed ack round trip, the smoothed
 * time to capture and encode one frame, and the kilobits sent in the last second.
 */
export const DeviceLiveStatsSchema = z.object({
  fps: z.number().optional(),
  targetFps: z.number().optional(),
  quality: z.number().optional(),
  maxEdge: z.number().optional(),
  rttMs: z.number().optional(),
  captureMs: z.number().optional(),
  kbps: z.number().optional(),
  /** `h264` / `jpeg` (agents from v0.12.7). */
  codec: z.string().optional(),
  /** Bitrate the encoder aims at now, kbit/s. */
  targetKbps: z.number().optional(),
  /** Smoothed encode time per frame. */
  encodeMs: z.number().optional(),
  /** Encoder in use (`DeviceVideoEncoder.api`) and whether it runs on hardware. */
  encoder: z.string().optional(),
  hardware: z.boolean().optional(),
});
export type DeviceLiveStats = z.infer<typeof DeviceLiveStatsSchema>;

const screenshotMeta = {
  /** JPEG pixel size. */
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  /** Device pixels the JPEG covers (region or full screen). */
  sourceWidth: z.number().int().positive(),
  sourceHeight: z.number().int().positive(),
  /** Top-left of the covered area in device pixels. */
  sourceX: z.number().int(),
  sourceY: z.number().int(),
};
export const DeviceBinaryHeaderSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("device.screenshot.response"),
    payload: z.object({
      requestId,
      error: z.null(),
      mime: z.literal("image/jpeg"),
      ...screenshotMeta,
    }),
  }),
  z.object({
    type: z.literal("device.live.frame"),
    streamId: id,
    seq: z.number().int().nonnegative(),
    mime: z.literal("image/jpeg"),
    ...screenshotMeta,
    /** Device clock when the screen was captured (agents from v0.12.7). */
    capturedAtMs: z.number().optional(),
    /** How the device's rate control sees the link (agents from v0.12.7). */
    stats: DeviceLiveStatsSchema.optional(),
  }),
  /**
   * One H.264 access unit (ADR-0076): Annex-B NAL units with start codes, in decode order (no
   * B-frames, so also presentation order). Every keyframe is an IDR preceded by SPS and PPS in the
   * same payload. A hop that drops a packet must drop every later one up to the next keyframe and
   * ask for one (`device.live.keyframe`).
   */
  z.object({
    type: z.literal("device.live.video"),
    streamId: id,
    seq: z.number().int().nonnegative(),
    /** `h264`. */
    codec: z.string(),
    keyframe: z.boolean(),
    /** Presentation time in microseconds since the stream (re)started; increases. */
    tsUs: z.number().int().nonnegative(),
    /** Coded size of the picture. */
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    /** Device pixels the picture covers (input space); the device may crop/scale. */
    sourceWidth: z.number().int().positive(),
    sourceHeight: z.number().int().positive(),
    sourceX: z.number().int(),
    sourceY: z.number().int(),
    /** Keyframes: RFC 6381 codec string (`avc1.42E01F`) for WebCodecs `configure`. */
    codecString: z.string().max(64).optional(),
    /**
     * Keyframes: AVCDecoderConfigurationRecord (avcC) of this SPS/PPS, base64, for decoders that
     * take a description (then convert NAL start codes to 4-byte lengths).
     */
    avcC: z.string().max(4096).optional(),
    /** Device clock at capture. */
    capturedAtMs: z.number().optional(),
    stats: DeviceLiveStatsSchema.optional(),
  }),
  /**
   * The device pointer while a stream with `cursor: true` runs (ADR-0076 §2): sent when it moves
   * (≤ 60 Hz) or changes shape. Payload: PNG of the shape (straight alpha) the first time a
   * `shapeId` is sent in this stream and after every `device.live.keyframe`; empty otherwise.
   */
  z.object({
    type: z.literal("device.live.cursor"),
    streamId: id,
    /** Device pixels, same space as input. */
    x: z.number(),
    y: z.number(),
    visible: z.boolean(),
    /** Stable for one shape during the stream; the app caches images by it. */
    shapeId: z.string().max(64).optional(),
    /** Image size and hotspot in image pixels (with a PNG payload). */
    width: z.number().int().nonnegative().optional(),
    height: z.number().int().nonnegative().optional(),
    hotX: z.number().int().optional(),
    hotY: z.number().int().optional(),
    /** Image pixels per device pixel (2 on a Retina display). */
    scale: z.number().positive().optional(),
  }),
  /** Either direction; `offset` = byte position of the payload in the file. */
  z.object({
    type: z.literal("device.file.chunk"),
    transferId: id,
    offset: z.number().int().nonnegative(),
  }),
  /** Live output of `device.shell.start`; `offset` = byte position in the shell's output. */
  z.object({
    type: z.literal("device.shell.output"),
    shellId: id,
    offset: z.number().int().nonnegative(),
  }),
  z.object({
    type: z.literal("device.shell.read.response"),
    payload: z.object({
      requestId,
      error: z.null(),
      shellId: id,
      offset: z.number().int().nonnegative(),
      /** Total output so far; `offset + payload bytes <= totalBytes`. */
      totalBytes: z.number().int().nonnegative(),
      /** Bytes before this offset were dropped from the device's retained window. */
      firstRetainedOffset: z.number().int().nonnegative(),
      running: z.boolean(),
      exitCode: z.number().int().nullable(),
    }),
  }),
]);
export type DeviceBinaryHeader = z.infer<typeof DeviceBinaryHeaderSchema>;

// ── Message unions ──────────────────────────────────────────────────────

/** Text frames the device sends. */
export const DeviceToDaemonMessageSchema = z.discriminatedUnion("type", [
  DevicePairHelloSchema,
  DevicePairConfirmSchema,
  DeviceHelloSchema,
  DeviceReconnectSchema,
  DevicePingSchema,
  DevicePongSchema,
  DeviceUpdateSchema,
  DeviceSessionResponseSchema,
  DeviceSessionStoppedSchema,
  DeviceAuditSchema,
  DeviceFilePushAckSchema,
  DeviceFilePullDoneSchema,
  DeviceShellExitedSchema,
  DeviceClipboardChangedSchema,
  ...DeviceResponseSchemas,
]);
export type DeviceToDaemonMessage = z.infer<typeof DeviceToDaemonMessageSchema>;

/** Text frames the daemon sends. */
export const DaemonToDeviceMessageSchema = z.discriminatedUnion("type", [
  DevicePairChallengeSchema,
  DevicePairResultSchema,
  DeviceChallengeSchema,
  DeviceWelcomeSchema,
  DeviceRejectedSchema,
  DevicePingSchema,
  DevicePongSchema,
  DeviceSessionRequestSchema,
  DeviceSessionEndSchema,
  DeviceFilePullAckSchema,
  DeviceLiveAckSchema,
  DeviceLiveKeyframeSchema,
  DeviceLiveFeedbackSchema,
  ...DeviceRequestSchemas,
]);
export type DaemonToDeviceMessage = z.infer<typeof DaemonToDeviceMessageSchema>;

export type DeviceRequest = z.infer<(typeof DeviceRequestSchemas)[number]>;
export type DeviceRequestType = DeviceRequest["type"];
/** A request before the sender assigns `requestId` (distributes over the union). */
export type DeviceRequestInput = DeviceRequest extends infer R
  ? R extends DeviceRequest
    ? Omit<R, "requestId">
    : never
  : never;
export type DeviceResponse = z.infer<(typeof DeviceResponseSchemas)[number]>;
export type DeviceResponseFor<T extends DeviceRequestType> = Extract<
  DeviceResponse,
  { type: T extends `${infer P}.request` ? `${P}.response` : never }
>;
export type DeviceRequestOf<T extends DeviceRequestType> = Extract<DeviceRequest, { type: T }>;

export function deviceResponseType<T extends DeviceRequestType>(
  type: T,
): T extends `${infer P}.request` ? `${P}.response` : never {
  return `${type.slice(0, -".request".length)}.response` as never;
}

// ── Binary envelope ─────────────────────────────────────────────────────

const BINARY_MAGIC = [0x4a, 0x44, 0x42, 0x31]; // "JDB1"

/**
 * Binary frame: `"JDB1"` · u32 BE header length · UTF-8 JSON header · payload bytes.
 * Must stay ≤ DEVICE_MAX_MESSAGE_BYTES in total.
 */
export function encodeDeviceBinaryFrame(
  header: DeviceBinaryHeader,
  payload: Uint8Array,
): Uint8Array {
  const headerBytes = new TextEncoder().encode(JSON.stringify(header));
  const out = new Uint8Array(8 + headerBytes.length + payload.length);
  out.set(BINARY_MAGIC, 0);
  new DataView(out.buffer).setUint32(4, headerBytes.length, false);
  out.set(headerBytes, 8);
  out.set(payload, 8 + headerBytes.length);
  return out;
}

export interface DecodedDeviceBinaryFrame {
  header: DeviceBinaryHeader;
  payload: Uint8Array;
}

/** Returns null for anything that is not a well-formed device binary frame. */
export function decodeDeviceBinaryFrame(bytes: Uint8Array): DecodedDeviceBinaryFrame | null {
  if (bytes.length < 8) return null;
  for (let i = 0; i < 4; i++) if (bytes[i] !== BINARY_MAGIC[i]) return null;
  const headerLength = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(
    4,
    false,
  );
  if (8 + headerLength > bytes.length) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + headerLength)));
  } catch {
    return null;
  }
  const header = DeviceBinaryHeaderSchema.safeParse(parsed);
  if (!header.success) return null;
  return { header: header.data, payload: bytes.subarray(8 + headerLength) };
}

/** The UTF-8 string a device signs in `device.hello`. */
export function deviceAuthSignedText(serverId: string, nonce: string): string {
  return `${DEVICE_AUTH_SIGNATURE_CONTEXT}:${serverId}:${nonce}`;
}
