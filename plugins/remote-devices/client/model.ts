import type {
  DeviceInputAction,
  DevicePlatform,
  RemoteDeviceActivity,
  RemoteDeviceTransfer,
  RemoteDeviceView,
} from "./types";

// Pure view logic of the Devices section (spec 45.1, 45.2). No React, no client.

export type DeviceFilter = "all" | "online" | "offline" | "in_use";
export const DEVICE_FILTERS: readonly DeviceFilter[] = ["all", "online", "offline", "in_use"];

/**
 * What the status chip shows: `controlled` is "In use by you" (the person's input in the last
 * 5 s, ADR-0082 §1).
 */
export type DeviceStatusKind = "online" | "offline" | "in_use" | "controlled" | "waiting";

export function deviceStatusKind(device: RemoteDeviceView): DeviceStatusKind {
  if (!device.online || device.state === "offline") return "offline";
  // An agent working next to the person still shows as "In use by {{agent}}"; the second chip
  // says "In use by you" (userAlsoInUse).
  if (device.inUseBy?.kind === "agent" && device.state !== "waiting_for_owner") return "in_use";
  if (device.userControl || device.inUseBy?.kind === "user") return "controlled";
  if (device.state === "waiting_for_owner") return "waiting";
  if (device.state === "in_use" || device.inUseBy) return "in_use";
  return "online";
}

/** Both use the device: the chip of the agent gets a second "In use by you" next to it. */
export function userAlsoInUse(device: RemoteDeviceView): boolean {
  return deviceStatusKind(device) === "in_use" && device.userControl === true;
}

export function matchesFilter(device: RemoteDeviceView, filter: DeviceFilter): boolean {
  const kind = deviceStatusKind(device);
  switch (filter) {
    case "all":
      return true;
    case "online":
      return kind !== "offline";
    case "offline":
      return kind === "offline";
    case "in_use":
      return kind === "in_use" || kind === "controlled" || kind === "waiting";
  }
}

const PLATFORM_LABELS: Record<DevicePlatform, string> = {
  windows: "Windows",
  macos: "macOS",
  linux: "Linux",
  android: "Android",
  ios: "iOS",
};

export function platformLabel(platform: string): string {
  return PLATFORM_LABELS[platform as DevicePlatform] ?? platform;
}

/** "macOS 15.1", "Android 14", "iOS 18.2 · iPhone 15". */
export function osLine(device: Pick<RemoteDeviceView, "platform" | "osVersion" | "model">): string {
  const os = `${platformLabel(device.platform)} ${device.osVersion}`.trim();
  return device.model ? `${os} · ${device.model}` : os;
}

export function matchesQuery(device: RemoteDeviceView, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return [device.name, platformLabel(device.platform), device.osVersion, device.model ?? ""]
    .join(" ")
    .toLowerCase()
    .includes(needle);
}

export type DeviceGroupId = "computers" | "phones";

export interface DeviceListRow {
  device: RemoteDeviceView;
  /** 1 for an iPhone/iPad listed under its iOS host. */
  depth: 0 | 1;
}

export interface DeviceGroup {
  id: DeviceGroupId;
  rows: DeviceListRow[];
}

function isComputer(device: RemoteDeviceView): boolean {
  return device.formFactor === "desktop";
}

function byName(a: RemoteDeviceView, b: RemoteDeviceView): number {
  return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
}

/**
 * Groups for the left column and the overview: computers first (an iOS host lists its iPhones
 * right under it), then phones and tablets paired on their own. A child that matches keeps its
 * host visible so it is never shown without the machine it hangs off.
 */
export function groupDevices(
  devices: readonly RemoteDeviceView[],
  options: { query: string; filter: DeviceFilter },
): DeviceGroup[] {
  const matches = (device: RemoteDeviceView) =>
    matchesQuery(device, options.query) && matchesFilter(device, options.filter);
  const children = new Map<string, RemoteDeviceView[]>();
  const roots: RemoteDeviceView[] = [];
  for (const device of devices) {
    if (device.childId) {
      const list = children.get(device.deviceId) ?? [];
      list.push(device);
      children.set(device.deviceId, list);
    } else {
      roots.push(device);
    }
  }
  const computers: DeviceListRow[] = [];
  const phones: DeviceListRow[] = [];
  const rootIds = new Set(roots.map((root) => root.deviceId));
  for (const root of roots.sort(byName)) {
    const kids = (children.get(root.deviceId) ?? []).sort(byName).filter(matches);
    if (!matches(root) && kids.length === 0) continue;
    const target = isComputer(root) ? computers : phones;
    target.push({ device: root, depth: 0 });
    for (const kid of kids) target.push({ device: kid, depth: 1 });
  }
  // Children whose host is not in the list (should not happen) still show, as phones.
  for (const [hostId, kids] of children) {
    if (rootIds.has(hostId)) continue;
    for (const kid of kids.sort(byName).filter(matches)) phones.push({ device: kid, depth: 0 });
  }
  const groups: DeviceGroup[] = [];
  if (computers.length) groups.push({ id: "computers", rows: computers });
  if (phones.length) groups.push({ id: "phones", rows: phones });
  return groups;
}

export function filterCounts(devices: readonly RemoteDeviceView[]): Record<DeviceFilter, number> {
  const counts: Record<DeviceFilter, number> = { all: 0, online: 0, offline: 0, in_use: 0 };
  for (const device of devices) {
    for (const filter of DEVICE_FILTERS) if (matchesFilter(device, filter)) counts[filter] += 1;
  }
  return counts;
}

/** Tabs of the device page that this device supports (spec 45.2). */
export type DeviceTab = "screen" | "files" | "shell" | "activity";

export function deviceTabs(device: RemoteDeviceView): DeviceTab[] {
  const tabs: DeviceTab[] = [];
  if (device.capabilities.includes("live") || device.capabilities.includes("screen"))
    tabs.push("screen");
  if (device.capabilities.includes("files") && device.policy.allowFiles) tabs.push("files");
  if (device.capabilities.includes("shell") && device.policy.allowShell) tabs.push("shell");
  tabs.push("activity");
  return tabs;
}

/** The i18n key of the line under the chips that says what to do about a child's state, or null. */
export function childStateHintKey(childState: string | null): string | null {
  return childState === "signing_needed" ? "remoteDevices.childStateHint.signing_needed" : null;
}

export function isTouchDevice(device: Pick<RemoteDeviceView, "capabilities">): boolean {
  return device.capabilities.includes("touch") && !device.capabilities.includes("input");
}

/**
 * A Linux device streams JPEG because its agent has no H.264 encoder: the owner can turn on
 * OpenH264 in the device agent's tray (ADR-0077). The app only says so; it cannot turn it on for
 * them. An agent that reports no features predates H.264 and has no such switch.
 */
export function showsOpenH264Hint(
  device: Pick<RemoteDeviceView, "platform" | "features">,
  codec: "h264" | "jpeg" | null,
): boolean {
  return (
    device.platform === "linux" &&
    codec === "jpeg" &&
    device.features !== undefined &&
    (device.features.videoEncoders ?? []).length === 0
  );
}

// ── Displays (ADR-0082 §2) ──────────────────────────────────────────────

/** `display` value of the stitched picture of every monitor. */
export const ALL_DISPLAYS = "all";

export interface DisplayOption {
  /** `DeviceDisplay.id`, or ALL_DISPLAYS. */
  id: string;
  /** 1-based position in the device's list (agents use the same number); 0 for all displays. */
  n: number;
  /** The name the OS gives the monitor, when it gives one. */
  name?: string;
  width: number;
  height: number;
  primary: boolean;
}

type DisplayDevice = Pick<RemoteDeviceView, "displays" | "features">;

/** The monitors a device can show one at a time; empty for a one-screen device (no picker). */
export function displayOptions(device: DisplayDevice): DisplayOption[] {
  const list = device.displays ?? [];
  if (list.length < 2 || device.features?.displays !== true) return [];
  const options: DisplayOption[] = list.map((display, index) => ({
    id: display.id,
    n: index + 1,
    ...(display.name ? { name: display.name } : {}),
    width: display.width,
    height: display.height,
    primary: display.primary === true,
  }));
  if (device.features.allDisplays === true) {
    const union = displayUnion(list);
    options.push({
      id: ALL_DISPLAYS,
      n: 0,
      width: union.width,
      height: union.height,
      primary: false,
    });
  }
  return options;
}

/** The rectangle covering every monitor; x/y are negative left of or above the primary. */
export function displayUnion(displays: readonly Rect[]): Rect {
  const x = Math.min(...displays.map((d) => d.x));
  const y = Math.min(...displays.map((d) => d.y));
  const right = Math.max(...displays.map((d) => d.x + d.width));
  const bottom = Math.max(...displays.map((d) => d.y + d.height));
  return { x, y, width: right - x, height: bottom - y };
}

/**
 * The display the view shows: the remembered one while the device still has it, else the
 * primary. Undefined for a one-screen device (the device picks its only screen).
 */
export function selectedDisplay(
  device: DisplayDevice,
  remembered: string | undefined,
): DisplayOption | undefined {
  const options = displayOptions(device);
  if (options.length === 0) return undefined;
  return (
    options.find((option) => option.id === remembered) ??
    options.find((option) => option.primary) ??
    options[0]
  );
}

/**
 * The monitor under a point of the "All displays" picture (pixels from the union's top-left),
 * with the point in that monitor's own pixels; null in the gap between monitors that do not
 * touch, where a click would reach no screen.
 */
export function displayAtPoint(
  displays: readonly (Rect & { id: string })[],
  point: { x: number; y: number },
): { id: string; x: number; y: number } | null {
  if (displays.length === 0) return null;
  const union = displayUnion(displays);
  const dx = point.x + union.x;
  const dy = point.y + union.y;
  for (const display of displays) {
    if (
      dx >= display.x &&
      dy >= display.y &&
      dx < display.x + display.width &&
      dy < display.y + display.height
    )
      return { id: display.id, x: dx - display.x, y: dy - display.y };
  }
  return null;
}

/**
 * Whether an input action of the "All displays" view reaches a screen: every point it presses
 * must be on a monitor. Moves over a gap are dropped quietly; keys and text have no point.
 */
export function actionOnDisplays(
  displays: readonly (Rect & { id: string })[],
  action: DeviceInputAction,
): boolean {
  switch (action.kind) {
    case "type":
    case "key":
      return true;
    case "drag":
    case "swipe":
      return displayAtPoint(displays, action.from) !== null;
    default:
      return displayAtPoint(displays, action) !== null;
  }
}

// ── Pairing ─────────────────────────────────────────────────────────────

export function formatCountdown(remainingMs: number): string {
  const total = Math.max(0, Math.ceil(remainingMs / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

/** "482913" → "482 913", easier to compare out loud. */
export function formatSas(code: string): string {
  return code.length === 6 ? `${code.slice(0, 3)} ${code.slice(3)}` : code;
}

// ── Device agent downloads ──────────────────────────────────────────────

export type AddDeviceKind = "windows" | "macos" | "linux" | "android" | "ios";
export const ADD_DEVICE_KINDS: readonly AddDeviceKind[] = [
  "windows",
  "macos",
  "linux",
  "android",
  "ios",
];

export const RELEASES_BASE_URL = "https://github.com/knoobdev/jagentdesk/releases";

export interface AgentDownload {
  /** i18n key under `remoteDevices.add.assets`. */
  labelKey: string;
  fileName: string;
  url: string;
}

/**
 * Release assets of the device agent (`.github/workflows/device-agent.yml`):
 * `JAgentDesk-Device-Agent-<version>-<os>-<arch>.*`. The agent pairs with this host, so the links
 * follow the host's version; a dev build (`0.0.0-…`) has no release and gets none.
 */
export function agentDownloads(kind: AddDeviceKind, version: string | null): AgentDownload[] {
  const v = normalizeReleaseVersion(version);
  if (!v) return [];
  const asset = (labelKey: string, suffix: string): AgentDownload => {
    const fileName = `JAgentDesk-Device-Agent-${v}-${suffix}`;
    return { labelKey, fileName, url: `${RELEASES_BASE_URL}/download/v${v}/${fileName}` };
  };
  switch (kind) {
    case "windows":
      return [
        asset("windowsX64", "windows-x64-setup.exe"),
        asset("windowsArm64", "windows-arm64-setup.exe"),
      ];
    case "macos":
      return [asset("macosArm64", "macos-arm64.zip"), asset("macosX64", "macos-x64.zip")];
    case "linux":
      return [
        asset("linuxDebX64", "linux-x64.deb"),
        asset("linuxDebArm64", "linux-arm64.deb"),
        asset("linuxRpmX64", "linux-x64.rpm"),
        asset("linuxRpmArm64", "linux-arm64.rpm"),
        asset("linuxTarX64", "linux-x64.tar.gz"),
        asset("linuxTarArm64", "linux-arm64.tar.gz"),
      ];
    case "ios":
      // An iPhone or iPad is controlled through a Mac or Linux host running the agent.
      return [
        asset("macosArm64", "macos-arm64.zip"),
        asset("macosX64", "macos-x64.zip"),
        asset("linuxDebX64", "linux-x64.deb"),
        asset("linuxDebArm64", "linux-arm64.deb"),
      ];
    case "android":
      return [asset("androidApk", "android.apk")];
  }
}

export function normalizeReleaseVersion(version: string | null | undefined): string | null {
  const trimmed = version?.trim().replace(/^v/, "") ?? "";
  if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/.test(trimmed)) return null;
  if (trimmed.startsWith("0.0.0")) return null;
  return trimmed;
}

// ── Live view geometry ──────────────────────────────────────────────────

export interface Size {
  width: number;
  height: number;
}

export interface Rect extends Size {
  x: number;
  y: number;
}

/** Where a `source`-sized frame lands inside `stage` with `contain` fitting. */
export function containRect(stage: Size, source: Size): Rect {
  if (stage.width <= 0 || stage.height <= 0 || source.width <= 0 || source.height <= 0)
    return { x: 0, y: 0, width: 0, height: 0 };
  const scale = Math.min(stage.width / source.width, stage.height / source.height);
  const width = source.width * scale;
  const height = source.height * scale;
  return { x: (stage.width - width) / 2, y: (stage.height - height) / 2, width, height };
}

/**
 * Maps a point on the stage (layout pixels) to device pixels of the frame. Points on the
 * letterbox outside the picture map to null, so a stray click never lands on the edge.
 */
export function stageToDevice(
  point: { x: number; y: number },
  stage: Size,
  source: Size,
): { x: number; y: number } | null {
  const rect = containRect(stage, source);
  if (rect.width === 0) return null;
  const rx = (point.x - rect.x) / rect.width;
  const ry = (point.y - rect.y) / rect.height;
  if (rx < 0 || ry < 0 || rx > 1 || ry > 1) return null;
  return {
    x: Math.min(source.width - 1, Math.round(rx * source.width)),
    y: Math.min(source.height - 1, Math.round(ry * source.height)),
  };
}

/** A press that moved less than this (layout px) is a click/tap, not a drag/swipe. */
export const DRAG_THRESHOLD = 6;
/** A touch held this long without moving is a long press. */
export const LONG_PRESS_MS = 500;

/**
 * Turns one pointer gesture on the stage into the device action: tap/click when it did not
 * move, long press when held, drag/swipe otherwise. `touch` devices get touch actions.
 */
export function gestureToAction(input: {
  from: { x: number; y: number };
  to: { x: number; y: number };
  durationMs: number;
  stage: Size;
  source: Size;
  touch: boolean;
  button?: "left" | "right" | "middle";
  clickCount?: number;
  /** The press came from a finger (phone app): a held press on a computer is a right click. */
  fromTouch?: boolean;
}): DeviceInputAction | null {
  const start = stageToDevice(input.from, input.stage, input.source);
  if (!start) return null;
  const moved = Math.hypot(input.to.x - input.from.x, input.to.y - input.from.y);
  if (moved < DRAG_THRESHOLD) {
    if (input.touch) {
      return input.durationMs >= LONG_PRESS_MS
        ? { kind: "long_press", ...start, durationMs: Math.min(10_000, input.durationMs) }
        : { kind: "tap", ...start };
    }
    if (input.fromTouch && input.durationMs >= LONG_PRESS_MS)
      return { kind: "click", ...start, button: "right", count: 1 };
    return {
      kind: "click",
      ...start,
      button: input.button ?? "left",
      count: Math.min(3, Math.max(1, input.clickCount ?? 1)),
    };
  }
  const clamped = {
    x: Math.max(0, Math.min(input.stage.width, input.to.x)),
    y: Math.max(0, Math.min(input.stage.height, input.to.y)),
  };
  const end = stageToDevice(clamped, input.stage, input.source) ?? start;
  const durationMs = Math.max(50, Math.min(10_000, Math.round(input.durationMs)));
  return input.touch
    ? { kind: "swipe", from: start, to: end, durationMs }
    : { kind: "drag", from: start, to: end, button: input.button ?? "left", durationMs };
}

// The keyboard mapping is shared with the Sims live view (ADR-0080):
// packages/app/src/live-view/live-keys.ts.

/** Wheel pixels → notches (positive = down/right), at most 10 per event. */
export function wheelToNotches(deltaX: number, deltaY: number): { dx: number; dy: number } {
  const notch = (delta: number) => {
    if (Math.abs(delta) < 1) return 0;
    const steps = Math.max(1, Math.round(Math.abs(delta) / 100));
    return Math.sign(delta) * Math.min(10, steps);
  };
  return { dx: notch(deltaX), dy: notch(deltaY) };
}

// ── Shell ───────────────────────────────────────────────────────────────

/**
 * Terminal output fixer for one shell. A PTY ends lines with CRLF; a shell without one (some
 * device agents run pipes) sends bare LF, which a terminal draws as a staircase. Bare LF becomes
 * CRLF until the stream shows a CRLF of its own; from then on output passes through untouched so
 * full-screen programs keep their cursor moves.
 */
export function createLineEndingFixer(): (data: string) => string {
  let pty = false;
  return (data) => {
    if (pty) return data;
    if (data.includes("\r\n")) {
      pty = true;
      return data;
    }
    return data.replace(/\r?\n/g, "\r\n");
  };
}

// ── Files ───────────────────────────────────────────────────────────────

export function isWindowsPath(path: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(path) || path.startsWith("\\\\");
}

export function joinDevicePath(dir: string, name: string): string {
  const sep = isWindowsPath(dir) ? "\\" : "/";
  return dir.endsWith(sep) ? `${dir}${name}` : `${dir}${sep}${name}`;
}

/** The parent folder, or null at (or above) the root it was opened from. */
export function parentDevicePath(path: string, root: string): string | null {
  const sep = isWindowsPath(path) ? "\\" : "/";
  const trimmed = path.length > 1 && path.endsWith(sep) ? path.slice(0, -1) : path;
  const rootTrimmed = root.length > 1 && root.endsWith(sep) ? root.slice(0, -1) : root;
  if (trimmed === rootTrimmed || !trimmed.startsWith(rootTrimmed)) return null;
  const index = trimmed.lastIndexOf(sep);
  if (index < 0) return null;
  const parent = trimmed.slice(0, index) || sep;
  return parent.length < rootTrimmed.length ? rootTrimmed : parent;
}

/** Breadcrumb segments from the root label down to `path`. */
export function pathCrumbs(
  path: string,
  root: { path: string; label: string },
): Array<{ label: string; path: string }> {
  const sep = isWindowsPath(root.path) ? "\\" : "/";
  const rootPath =
    root.path.length > 1 && root.path.endsWith(sep) ? root.path.slice(0, -1) : root.path;
  const crumbs = [{ label: root.label, path: root.path }];
  if (!path.startsWith(rootPath)) return crumbs;
  let current = rootPath;
  for (const part of path.slice(rootPath.length).split(sep).filter(Boolean)) {
    current = current.endsWith(sep) ? `${current}${part}` : `${current}${sep}${part}`;
    crumbs.push({ label: part, path: current });
  }
  return crumbs;
}

export function baseName(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 10 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

export function transferFraction(transfer: Pick<RemoteDeviceTransfer, "size" | "bytesDone">) {
  if (transfer.size <= 0) return 0;
  return Math.max(0, Math.min(1, transfer.bytesDone / transfer.size));
}

export function isTransferActive(transfer: Pick<RemoteDeviceTransfer, "state">): boolean {
  return transfer.state === "running" || transfer.state === "waiting";
}

/** Newest first; at most `limit` finished ones after every active one. */
export function visibleTransfers(
  transfers: readonly RemoteDeviceTransfer[],
  deviceKey: string,
  limit = 8,
): RemoteDeviceTransfer[] {
  const mine = transfers
    .filter((transfer) => transfer.deviceKey === deviceKey)
    .sort((a, b) => b.startedAtMs - a.startedAtMs);
  const active = mine.filter(isTransferActive);
  const done = mine.filter((transfer) => !isTransferActive(transfer)).slice(0, limit);
  return [...active, ...done];
}

// ── Activity ────────────────────────────────────────────────────────────

export function activityAgents(entries: readonly RemoteDeviceActivity[]): string[] {
  const ids = new Set<string>();
  for (const entry of entries) if (entry.agent_id) ids.add(entry.agent_id);
  return [...ids].sort();
}

/** "device_click" → "click", "take_control" → "take control". */
export function activityActionLabel(action: string): string {
  return action.replace(/^device[._]/, "").replace(/[._]/g, " ");
}

/** Keeps the newest `limit` entries, newest first, without duplicates. */
export function mergeActivity(
  current: readonly RemoteDeviceActivity[],
  incoming: readonly RemoteDeviceActivity[],
  limit = 500,
): RemoteDeviceActivity[] {
  const seen = new Set<string>();
  const merged: RemoteDeviceActivity[] = [];
  for (const entry of [...incoming, ...current].sort((a, b) => b.ts_ms - a.ts_ms)) {
    const id = `${entry.ts_ms}|${entry.device_id}|${entry.action}|${entry.agent_id ?? ""}|${entry.actor}`;
    if (seen.has(id)) continue;
    seen.add(id);
    merged.push(entry);
    if (merged.length >= limit) break;
  }
  return merged;
}
