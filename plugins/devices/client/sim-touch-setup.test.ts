import { describe, expect, it, vi } from "vitest";

// The host API re-exports these screen-level modules; Vitest cannot load React Navigation's
// Flow sources, and none of them are exercised here.
vi.mock("expo-router/react-navigation", () => ({ useIsFocused: () => true }));
vi.mock("@/composer", () => ({ Composer: () => null }));
vi.mock("@/panels/agent-panel", () => ({ AgentConversationPanel: () => null }));
// The full host API loads every built-in and hits their import cycle; sim-phone needs only these.
vi.mock("../../../packages/app/src/plugins/builtin/host-api", async () => ({
  bytesToBase64: (await import("@/utils/base64-bytes")).bytesToBase64,
  Skeleton: (await import("@/components/ui/skeleton")).Skeleton,
  useSurfaceInView: (await import("@/hooks/use-surface-in-view")).useSurfaceInView,
}));
import type { SimDevice } from "@jagentdesk/protocol/simulator/rpc-schemas";
import { READINESS_COPY, deviceErrorCopy } from "./sim-device-errors";
import { isDeviceLive, needsTouchSetup } from "./sim-phone";
import { opensTouchSetup, stepAfterPrepare } from "./sim-touch-setup";

const IPHONE: SimDevice = {
  udid: "ios:00008110-001A2B3C4D5E6F70",
  name: "<device name>",
  state: "Connected",
  isBooted: true,
  runtime: "iOS 17.4",
  deviceType: "iPhone14,2",
  slimState: "unknown",
  platform: "ios",
  kind: "physical",
  connection: "usb",
  controlEnabled: true,
  readiness: "needs_wda",
  screenAvailable: true,
  osVersion: "17.4",
  model: "iPhone14,2",
};

describe("iPhone view first (spec 27.5)", () => {
  it("shows the screen of an iPhone without WebDriverAgent once control is on", () => {
    expect(isDeviceLive(IPHONE)).toBe(true);
    expect(isDeviceLive({ ...IPHONE, controlEnabled: false })).toBe(false);
    expect(
      isDeviceLive({ ...IPHONE, readiness: "needs_developer_mode", screenAvailable: false }),
    ).toBe(false);
  });

  it("keeps older daemons, which send no screenAvailable, on readiness ready", () => {
    const { screenAvailable: _omit, ...old } = IPHONE;
    expect(isDeviceLive(old)).toBe(false);
    expect(isDeviceLive({ ...old, readiness: "ready" })).toBe(true);
  });

  it("asks for touch setup only on a physical iPhone without a usable WDA", () => {
    expect(needsTouchSetup(IPHONE)).toBe(true);
    expect(needsTouchSetup({ ...IPHONE, readiness: "wda_expired" })).toBe(true);
    expect(needsTouchSetup({ ...IPHONE, readiness: "ready" })).toBe(false);
    expect(needsTouchSetup({ ...IPHONE, platform: "android", udid: "android:serial:R58M" })).toBe(
      false,
    );
  });
});

describe("Enable touch in place (spec 27.4)", () => {
  const A = { id: "apl_a1b2c3", label: "<apple-id-a> (Free · Personal Team)" };
  const B = { id: "apl_d4e5f6", label: "<apple-id-b> (Paid)" };

  it("goes on with the touch once WDA is ready", () => {
    expect(stepAfterPrepare({ error: null, accounts: [] })).toEqual({ kind: "done" });
  });

  it("offers the saved accounts when several are signed in", () => {
    expect(stepAfterPrepare({ error: "account_required", accounts: [A, B] })).toEqual({
      kind: "choose_account",
      accounts: [A, B],
    });
  });

  it("opens Add Apple ID in the same dialog when no account is saved", () => {
    expect(stepAfterPrepare({ error: "no_apple_account", accounts: [] })).toEqual({
      kind: "add_apple_id",
    });
    expect(stepAfterPrepare({ error: "apple_account_required", accounts: [] })).toEqual({
      kind: "add_apple_id",
    });
  });

  it("shows any other refusal with its copy", () => {
    expect(stepAfterPrepare({ error: "tool_missing", accounts: [] })).toEqual({
      kind: "failed",
      message: deviceErrorCopy("tool_missing"),
    });
  });

  // ADR-0085: Sideload signs WebDriverAgent; while it is off the dialog offers to turn it on.
  it("offers to turn on Sideload when it is off", () => {
    expect(stepAfterPrepare({ error: "sideload_unavailable", accounts: [] })).toEqual({
      kind: "sideload_off",
    });
    expect(deviceErrorCopy("sideload_unavailable")).toBe(
      "Signing the control app needs the Sideload plugin.",
    );
  });

  it("says why touch failed when iOS would not load WebDriverAgent", () => {
    expect(stepAfterPrepare({ error: "wda_failed", accounts: [] })).toEqual({
      kind: "failed",
      message: "WebDriverAgent could not start on the phone. Tap Enable touch to sign it again.",
    });
  });

  it("opens the dialog on wda_required only", () => {
    expect(opensTouchSetup("wda_required")).toBe(true);
    expect(opensTouchSetup("control_disabled")).toBe(false);
    expect(opensTouchSetup(null)).toBe(false);
  });

  it("no longer sends the user to a separate Prepare step or the Sideload tab", () => {
    const copy = [...Object.values(READINESS_COPY), deviceErrorCopy("no_apple_account")].join(" ");
    expect(copy).not.toMatch(/Prepare the device|in Sideload first/);
  });
});
