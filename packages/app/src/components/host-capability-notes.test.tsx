/** @vitest-environment jsdom */
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { HostCapabilities } from "@jagentdesk/protocol/host-capabilities";
import { i18n } from "@/i18n/i18next";
import { capabilityNoteSentence, HostCapabilityNotes } from "./host-capability-notes";

void i18n;
const store = vi.hoisted(() => ({ host: undefined as HostCapabilities | undefined }));
vi.mock("@/stores/session-store", () => ({
  useSessionStore: (select: (state: unknown) => unknown) =>
    select({ sessions: { host: { serverInfo: { capabilities: { host: store.host } } } } }),
}));
vi.mock("@/runtime/host-runtime", () => ({ useHostRuntimeClient: () => null }));
afterEach(() => {
  cleanup();
  store.host = undefined;
});

const NOTES = [
  { id: "iosSideload" as const, label: "Install on iPhones and iPads" },
  { id: "androidPhysical" as const, label: "Install on Android phones" },
];

// The r11 shot: a host without go-ios or adb read "…iPhones and iPads Install Android SDK…" as
// one run-together line under "Plugin turned off".
it("lists each missing tool as its own sentence with an install action", () => {
  store.host = {
    iosSideload: {
      state: "missing_tool",
      reason: "go-ios is needed to reach iPhones and iPads",
      version: null,
      installable: ["go-ios"],
    },
    androidPhysical: {
      state: "missing_tool",
      reason: "Install Android SDK Platform-Tools (adb) to use Android phones",
      version: null,
      installable: [],
    },
  };
  render(
    <HostCapabilityNotes serverId="host" notes={NOTES} intro="Signing works without these." />,
  );
  expect(screen.getByTestId("host-capability-note-iosSideload").textContent).toContain(
    "go-ios is needed to reach iPhones and iPads.",
  );
  expect(screen.getByTestId("host-capability-note-androidPhysical").textContent).toContain(
    "Install Android SDK Platform-Tools (adb) to use Android phones.",
  );
  expect(screen.getByRole("button", { name: "Install go-ios" })).toBeTruthy();
  expect(screen.queryByText("Plugin turned off")).toBe(null);
});

it("shows nothing while the host is checking or when every tool is there", () => {
  const { container, rerender } = render(<HostCapabilityNotes serverId="host" notes={NOTES} />);
  expect(container.textContent).toBe("");
  store.host = {
    iosSideload: { state: "available", reason: "", version: "1.3.2", installable: [] },
    androidPhysical: { state: "available", reason: "", version: "1.0.41", installable: [] },
  };
  rerender(<HostCapabilityNotes serverId="host" notes={NOTES} />);
  expect(screen.queryByTestId("host-capability-notes")).toBe(null);
});

it("ends a reason with one full stop", () => {
  expect(capabilityNoteSentence("go-ios is needed")).toBe("go-ios is needed.");
  expect(capabilityNoteSentence("Start Docker.")).toBe("Start Docker.");
  expect(capabilityNoteSentence("")).toBe("");
});
