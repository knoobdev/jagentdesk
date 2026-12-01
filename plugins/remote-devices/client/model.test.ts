import { describe, expect, it } from "vitest";
import {
  agentDownloads,
  childStateHintKey,
  createLineEndingFixer,
  containRect,
  deviceStatusKind,
  deviceTabs,
  filterCounts,
  formatBytes,
  formatCountdown,
  gestureToAction,
  groupDevices,
  keyEventToAction,
  liveKeyDown,
  mergeActivity,
  normalizeReleaseVersion,
  parentDevicePath,
  textEditToActions,
  pathCrumbs,
  joinDevicePath,
  showsOpenH264Hint,
  stageToDevice,
  visibleTransfers,
  wheelToNotches,
} from "./model";
import type { RemoteDeviceTransfer, RemoteDeviceView } from "./types";

function device(overrides: Partial<RemoteDeviceView>): RemoteDeviceView {
  return {
    key: "d1",
    deviceId: "d1",
    childId: null,
    name: "Studio Mac",
    platform: "macos",
    formFactor: "desktop",
    osVersion: "15.1",
    model: null,
    agentVersion: "0.13.0",
    online: true,
    state: "online",
    inUseBy: null,
    lastSeenMs: 0,
    pairedAtMs: 0,
    policy: { mode: "ask", allowShell: true, allowFiles: true, paused: false },
    capabilities: ["screen", "live", "input", "files", "shell"],
    fileRoots: [],
    screen: { width: 2560, height: 1600 },
    status: null,
    childState: null,
    resignDueInDays: null,
    ...overrides,
  };
}

const host = device({
  key: "h",
  deviceId: "h",
  name: "Build Mac",
  capabilities: ["screen", "ios_host"],
});
const iphoneA = device({
  key: "h/a",
  deviceId: "h",
  childId: "a",
  name: "iPhone A",
  platform: "ios",
  formFactor: "phone",
  online: true,
});
const iphoneB = device({
  key: "h/b",
  deviceId: "h",
  childId: "b",
  name: "iPhone B",
  platform: "ios",
  formFactor: "phone",
  online: false,
  state: "offline",
});
const pixel = device({
  key: "p",
  deviceId: "p",
  name: "Pixel",
  platform: "android",
  formFactor: "phone",
  state: "in_use",
  inUseBy: { kind: "agent", agentId: "ag1", agentTitle: "Fix login" },
});
const linux = device({ key: "l", deviceId: "l", name: "Alpha box", platform: "linux" });

describe("status", () => {
  it("classifies states", () => {
    expect(deviceStatusKind(linux)).toBe("online");
    expect(deviceStatusKind(iphoneB)).toBe("offline");
    expect(deviceStatusKind(pixel)).toBe("in_use");
    expect(deviceStatusKind(device({ state: "waiting_for_owner" }))).toBe("waiting");
    expect(deviceStatusKind(device({ state: "in_use", inUseBy: { kind: "user" } }))).toBe(
      "controlled",
    );
  });

  it("counts filters", () => {
    expect(filterCounts([host, iphoneA, iphoneB, pixel, linux])).toEqual({
      all: 5,
      online: 4,
      offline: 1,
      in_use: 1,
    });
  });
});

describe("groupDevices", () => {
  const all = [pixel, iphoneB, host, linux, iphoneA];

  it("lists computers with their iPhones under the host, then phones", () => {
    const groups = groupDevices(all, { query: "", filter: "all" });
    expect(groups.map((group) => group.id)).toEqual(["computers", "phones"]);
    expect(groups[0].rows.map((row) => [row.device.key, row.depth])).toEqual([
      ["l", 0],
      ["h", 0],
      ["h/a", 1],
      ["h/b", 1],
    ]);
    expect(groups[1].rows.map((row) => row.device.key)).toEqual(["p"]);
  });

  it("keeps the host of a matching child", () => {
    const groups = groupDevices(all, { query: "", filter: "offline" });
    expect(groups).toHaveLength(1);
    expect(groups[0].rows.map((row) => row.device.key)).toEqual(["h", "h/b"]);
  });

  it("searches by name and OS", () => {
    expect(groupDevices(all, { query: "android", filter: "all" })[0].rows).toHaveLength(1);
    expect(groupDevices(all, { query: "zzz", filter: "all" })).toEqual([]);
  });
});

describe("tabs", () => {
  it("drops Files/Shell when the owner turned them off", () => {
    expect(deviceTabs(linux)).toEqual(["screen", "files", "shell", "activity"]);
    expect(
      deviceTabs(
        device({ policy: { mode: "ask", allowShell: false, allowFiles: false, paused: false } }),
      ),
    ).toEqual(["screen", "activity"]);
  });
});

describe("pairing", () => {
  it("formats the countdown", () => {
    expect(formatCountdown(600_000)).toBe("10:00");
    expect(formatCountdown(61_001)).toBe("1:02");
    expect(formatCountdown(-5)).toBe("0:00");
  });

  it("builds release asset links for the host version", () => {
    const windows = agentDownloads("windows", "0.12.5");
    expect(windows[0].fileName).toBe("JAgentDesk-Device-Agent-0.12.5-windows-x64-setup.exe");
    expect(windows[0].url).toBe(
      "https://github.com/knoobdev/jagentdesk/releases/download/v0.12.5/JAgentDesk-Device-Agent-0.12.5-windows-x64-setup.exe",
    );
    expect(agentDownloads("macos", "v0.13.0").map((d) => d.fileName)).toEqual([
      "JAgentDesk-Device-Agent-0.13.0-macos-arm64.zip",
      "JAgentDesk-Device-Agent-0.13.0-macos-x64.zip",
    ]);
    expect(agentDownloads("linux", "0.13.0")).toHaveLength(6);
    expect(agentDownloads("android", "0.13.0")[0].fileName).toBe(
      "JAgentDesk-Device-Agent-0.13.0-android.apk",
    );
    expect(agentDownloads("linux", "0.0.0-dev")).toEqual([]);
    expect(agentDownloads("linux", null)).toEqual([]);
    expect(normalizeReleaseVersion("0.13.0-beta.2")).toBe("0.13.0-beta.2");
  });
});

describe("live view geometry", () => {
  const stage = { width: 800, height: 600 };
  const wide = { width: 1600, height: 900 };

  it("letterboxes a wide frame", () => {
    expect(containRect(stage, wide)).toEqual({ x: 0, y: 75, width: 800, height: 450 });
  });

  it("maps stage points to device pixels and rejects the letterbox", () => {
    expect(stageToDevice({ x: 400, y: 300 }, stage, wide)).toEqual({ x: 800, y: 450 });
    expect(stageToDevice({ x: 0, y: 75 }, stage, wide)).toEqual({ x: 0, y: 0 });
    expect(stageToDevice({ x: 800, y: 525 }, stage, wide)).toEqual({ x: 1599, y: 899 });
    expect(stageToDevice({ x: 400, y: 20 }, stage, wide)).toBeNull();
  });

  it("turns gestures into actions", () => {
    const base = { stage, source: wide, from: { x: 400, y: 300 } };
    expect(
      gestureToAction({ ...base, to: { x: 402, y: 301 }, durationMs: 80, touch: false }),
    ).toEqual({ kind: "click", x: 800, y: 450, button: "left", count: 1 });
    expect(
      gestureToAction({
        ...base,
        to: { x: 400, y: 300 },
        durationMs: 80,
        touch: false,
        button: "right",
        clickCount: 2,
      }),
    ).toEqual({ kind: "click", x: 800, y: 450, button: "right", count: 2 });
    expect(
      gestureToAction({ ...base, to: { x: 400, y: 300 }, durationMs: 90, touch: true }),
    ).toEqual({ kind: "tap", x: 800, y: 450 });
    expect(
      gestureToAction({ ...base, to: { x: 400, y: 300 }, durationMs: 700, touch: true }),
    ).toEqual({ kind: "long_press", x: 800, y: 450, durationMs: 700 });
    expect(
      gestureToAction({ ...base, to: { x: 400, y: 100 }, durationMs: 300, touch: true }),
    ).toEqual({ kind: "swipe", from: { x: 800, y: 450 }, to: { x: 800, y: 50 }, durationMs: 300 });
    expect(
      gestureToAction({ ...base, to: { x: 600, y: 300 }, durationMs: 250, touch: false }),
    ).toEqual({
      kind: "drag",
      from: { x: 800, y: 450 },
      to: { x: 1200, y: 450 },
      button: "left",
      durationMs: 250,
    });
    expect(
      gestureToAction({
        ...base,
        from: { x: 5, y: 5 },
        to: { x: 5, y: 5 },
        durationMs: 1,
        touch: true,
      }),
    ).toBeNull();
  });
});

describe("keyboard", () => {
  const key = (k: string, mods: Partial<Record<"ctrl" | "alt" | "shift" | "meta", boolean>> = {}) =>
    keyEventToAction({
      key: k,
      ctrlKey: mods.ctrl ?? false,
      altKey: mods.alt ?? false,
      shiftKey: mods.shift ?? false,
      metaKey: mods.meta ?? false,
    });

  it("types printable text and sends chords", () => {
    expect(key("a")).toEqual({ kind: "type", text: "a" });
    expect(key("A", { shift: true })).toEqual({ kind: "type", text: "A" });
    expect(key("ế")).toEqual({ kind: "type", text: "ế" });
    expect(key(" ")).toEqual({ kind: "type", text: " " });
    expect(key(" ", { ctrl: true })).toEqual({ kind: "key", keys: ["ctrl+space"] });
    expect(key("Enter")).toEqual({ kind: "key", keys: ["enter"] });
    expect(key("Tab", { shift: true })).toEqual({ kind: "key", keys: ["shift+tab"] });
    expect(key("s", { ctrl: true })).toEqual({ kind: "key", keys: ["ctrl+s"] });
    expect(key("T", { meta: true, shift: true })).toEqual({ kind: "key", keys: ["shift+cmd+t"] });
    expect(key("+", { ctrl: true })).toEqual({ kind: "key", keys: ["ctrl+plus"] });
    expect(key("F5")).toEqual({ kind: "key", keys: ["f5"] });
    expect(key("Shift", { shift: true })).toBeNull();
    expect(key("Dead")).toBeNull();
  });

  it("sends named keys and chords from the focused live view, passes text and paste", () => {
    const down = (
      k: string,
      mods: Partial<Record<"ctrl" | "alt" | "shift" | "meta", boolean>> = {},
    ) =>
      liveKeyDown({
        key: k,
        ctrlKey: mods.ctrl ?? false,
        altKey: mods.alt ?? false,
        shiftKey: mods.shift ?? false,
        metaKey: mods.meta ?? false,
      });
    expect(down("a")).toEqual({ kind: "pass" });
    expect(down("ế")).toEqual({ kind: "pass" });
    expect(down("v", { meta: true })).toEqual({ kind: "pass" });
    expect(down("V", { ctrl: true, shift: true })).toEqual({ kind: "pass" });
    expect(down("Process")).toEqual({ kind: "pass" });
    expect(down("Escape")).toEqual({ kind: "send", action: { kind: "key", keys: ["escape"] } });
    expect(down("Backspace")).toEqual({
      kind: "send",
      action: { kind: "key", keys: ["backspace"] },
    });
    expect(down("ArrowLeft")).toEqual({ kind: "send", action: { kind: "key", keys: ["left"] } });
    expect(down("c", { meta: true })).toEqual({
      kind: "send",
      action: { kind: "key", keys: ["cmd+c"] },
    });
    expect(
      liveKeyDown({
        key: "a",
        ctrlKey: false,
        altKey: false,
        shiftKey: false,
        metaKey: false,
        isComposing: true,
      }),
    ).toEqual({ kind: "pass" });
  });

  it("turns hidden-input edits into typing, including Vietnamese IME rewrites", () => {
    expect(textEditToActions(" ", " Xin chào")).toEqual([{ kind: "type", text: "Xin chào" }]);
    // Telex: "a" then "a" → "â" rewrites the last letter.
    expect(textEditToActions(" Vi", " Vie")).toEqual([{ kind: "type", text: "e" }]);
    expect(textEditToActions(" Vie", " Viê")).toEqual([
      { kind: "key", keys: ["backspace"] },
      { kind: "type", text: "ê" },
    ]);
    expect(textEditToActions(" ab", " ")).toEqual([
      { kind: "key", keys: ["backspace"] },
      { kind: "key", keys: ["backspace"] },
    ]);
    expect(textEditToActions(" ", "")).toEqual([{ kind: "key", keys: ["backspace"] }]);
    expect(textEditToActions(" x", " x")).toEqual([]);
  });

  it("converts wheel pixels to notches", () => {
    expect(wheelToNotches(0, 120)).toEqual({ dx: 0, dy: 1 });
    expect(wheelToNotches(-250, 0)).toEqual({ dx: -3, dy: 0 });
    expect(wheelToNotches(0, 5000)).toEqual({ dx: 0, dy: 10 });
    expect(wheelToNotches(0.2, 0)).toEqual({ dx: 0, dy: 0 });
  });
});

describe("shell line endings", () => {
  it("turns bare LF into CRLF until the stream shows CRLF", () => {
    const fix = createLineEndingFixer();
    expect(fix("a\nb\n")).toBe("a\r\nb\r\n");
    expect(fix("prompt$ ")).toBe("prompt$ ");
    expect(fix("c\r\nd\n")).toBe("c\r\nd\n");
    expect(fix("e\n")).toBe("e\n");
  });
});

describe("files", () => {
  it("joins and walks up device paths", () => {
    expect(joinDevicePath("/home/me", "a.txt")).toBe("/home/me/a.txt");
    expect(joinDevicePath("C:\\Users\\me\\", "a.txt")).toBe("C:\\Users\\me\\a.txt");
    expect(parentDevicePath("/home/me/docs", "/home/me")).toBe("/home/me");
    expect(parentDevicePath("/home/me", "/home/me")).toBeNull();
    expect(parentDevicePath("C:\\Users\\me\\x", "C:\\Users\\me")).toBe("C:\\Users\\me");
  });

  it("builds breadcrumbs from the root", () => {
    expect(pathCrumbs("/home/me/docs/a", { path: "/home/me", label: "Home" })).toEqual([
      { label: "Home", path: "/home/me" },
      { label: "docs", path: "/home/me/docs" },
      { label: "a", path: "/home/me/docs/a" },
    ]);
  });

  it("formats sizes", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(200 * 1024 * 1024)).toBe("200 MB");
  });

  it("shows active transfers first", () => {
    const t = (id: string, state: string, startedAtMs: number): RemoteDeviceTransfer => ({
      transferId: id,
      deviceKey: "d1",
      direction: "push",
      localPath: "/tmp/x",
      remotePath: "/home/x",
      size: 10,
      bytesDone: 5,
      state,
      error: null,
      resumes: 0,
      startedAtMs,
      updatedAtMs: startedAtMs,
    });
    const list = [t("a", "done", 3), t("b", "running", 1), t("c", "waiting", 2), t("d", "done", 4)];
    expect(visibleTransfers(list, "d1").map((x) => x.transferId)).toEqual(["c", "b", "d", "a"]);
    expect(visibleTransfers(list, "other")).toEqual([]);
  });
});

describe("activity", () => {
  it("merges newest first without duplicates", () => {
    const e = (ts: number, action: string) => ({
      ts_ms: ts,
      device_id: "d1",
      actor: "agent",
      agent_id: "ag",
      action,
      ok: true,
    });
    expect(
      mergeActivity([e(2, "click"), e(1, "type")], [e(3, "key"), e(2, "click")]).map(
        (entry) => entry.ts_ms,
      ),
    ).toEqual([3, 2, 1]);
  });
});

describe("gestureToAction from a finger on a computer (ADR-0076 §2)", () => {
  it("a held press is a right click, a quick one a left click", () => {
    const base = {
      from: { x: 50, y: 50 },
      to: { x: 51, y: 50 },
      stage: { width: 100, height: 100 },
      source: { width: 1000, height: 1000 },
      touch: false,
      fromTouch: true,
    };
    expect(gestureToAction({ ...base, durationMs: 700 })).toEqual({
      kind: "click",
      x: 500,
      y: 500,
      button: "right",
      count: 1,
    });
    expect(gestureToAction({ ...base, durationMs: 100 })).toMatchObject({ button: "left" });
  });
});

describe("showsOpenH264Hint", () => {
  const linuxWith = (features: RemoteDeviceView["features"]) => ({
    platform: "linux" as const,
    features,
  });
  const openh264 = {
    codec: "h264",
    api: "openh264",
    hardware: false,
  } as NonNullable<NonNullable<RemoteDeviceView["features"]>["videoEncoders"]>[number];

  it("shows on a Linux device streaming JPEG because it has no encoder", () => {
    expect(showsOpenH264Hint(linuxWith({ videoEncoders: [] }), "jpeg")).toBe(true);
    expect(showsOpenH264Hint(linuxWith({ cursor: true }), "jpeg")).toBe(true);
  });

  it("stays hidden when the device has an encoder, streams H.264 or has not started", () => {
    expect(showsOpenH264Hint(linuxWith({ videoEncoders: [openh264] }), "jpeg")).toBe(false);
    expect(showsOpenH264Hint(linuxWith({ videoEncoders: [openh264] }), "h264")).toBe(false);
    expect(showsOpenH264Hint(linuxWith({ videoEncoders: [] }), null)).toBe(false);
  });

  it("is only for Linux agents that report features", () => {
    expect(
      showsOpenH264Hint({ platform: "windows", features: { videoEncoders: [] } }, "jpeg"),
    ).toBe(false);
    expect(showsOpenH264Hint({ platform: "macos", features: {} }, "jpeg")).toBe(false);
    expect(showsOpenH264Hint({ platform: "android", features: {} }, "jpeg")).toBe(false);
    expect(showsOpenH264Hint(linuxWith(undefined), "jpeg")).toBe(false);
  });
});

describe("childStateHintKey", () => {
  it("tells the owner where to sign in when the iPhone needs signing", () => {
    expect(childStateHintKey("signing_needed")).toBe("remoteDevices.childStateHint.signing_needed");
    expect(childStateHintKey("passcode_needed")).toBeNull();
    expect(childStateHintKey(null)).toBeNull();
  });
});
