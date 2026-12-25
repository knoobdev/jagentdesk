/** @vitest-environment jsdom */
import React from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { queryClient } from "@/data/query-client";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { i18n } from "@/i18n/i18next";
import {
  BuiltinPluginScreenBoundary,
  builtinPluginScreenLayout,
  LEFT_SCREEN_UNMOUNT_MS,
} from "./route-boundary";
import { HostRouteProvider, useHostRouteServerId } from "@/navigation/host-route-context";
import { useRetainedPanelActive } from "@/components/retained-panel";

void i18n;
const state = vi.hoisted(() => ({
  enabled: false,
  data: {
    canManage: true,
    plugins: [
      {
        id: "docker",
        name: "Docker",
        enabled: false,
        available: true,
        requires: [],
        unavailableReason: undefined as string | undefined,
      },
    ],
  },
  set: vi.fn(),
  connected: true,
  isError: false,
  focused: true,
}));
vi.mock("expo-router/react-navigation", () => ({ useIsFocused: () => state.focused }));
vi.mock("./hooks", () => ({
  useBuiltinPluginEnabled: () => state.enabled,
  useBuiltinPlugins: () => state,
}));
beforeEach(() => {
  state.enabled = false;
  state.focused = true;
  state.data.canManage = true;
  state.data.plugins[0] = {
    id: "docker",
    name: "Docker",
    enabled: false,
    available: true,
    requires: [],
    unavailableReason: undefined,
  };
  state.set.mockReset().mockResolvedValue(undefined);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function fakeNavigation(focused: boolean) {
  const listeners = { focus: new Set<() => void>(), blur: new Set<() => void>() };
  const navigation = {
    focused,
    isFocused: () => navigation.focused,
    addListener(type: "focus" | "blur", callback: () => void) {
      listeners[type].add(callback);
      return () => listeners[type].delete(callback);
    },
    emit(type: "focus" | "blur") {
      navigation.focused = type === "focus";
      for (const callback of listeners[type]) callback();
    },
  };
  return navigation;
}
const wrapper = ({ children }: { children: React.ReactNode }) => (
  <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
);
it("shows the disabled screen and lets an owner turn it on", async () => {
  render(
    <BuiltinPluginScreenBoundary serverId="host" id="docker">
      <span>Docker screen</span>
    </BuiltinPluginScreenBoundary>,
    { wrapper },
  );
  expect(screen.queryByText("Docker screen")).toBe(null);
  expect(screen.getByText("Plugin turned off").textContent).toBe("Plugin turned off");
  fireEvent.click(screen.getByRole("button", { name: "Turn on" }));
  await waitFor(() => expect(state.set).toHaveBeenCalledWith("docker", true, false));
});
it("says an on plugin is unavailable here instead of turned off", () => {
  state.data.plugins[0] = {
    ...state.data.plugins[0]!,
    enabled: true,
    available: false,
    unavailableReason: "Docker needs a Linux, macOS or Windows host.",
  };
  render(
    <BuiltinPluginScreenBoundary serverId="host" id="docker">
      <span>Docker screen</span>
    </BuiltinPluginScreenBoundary>,
    { wrapper },
  );
  expect(screen.getByText("Not available on this host").textContent).toBe(
    "Not available on this host",
  );
  expect(screen.queryByText("Plugin turned off")).toBe(null);
  expect(screen.getByText("Docker needs a Linux, macOS or Windows host.")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Turn on" })).toBe(null);
});
it("hides Turn on for a session without daemon.manage", () => {
  state.data.canManage = false;
  render(
    <BuiltinPluginScreenBoundary serverId="host" id="docker">
      <span>Docker screen</span>
    </BuiltinPluginScreenBoundary>,
    { wrapper },
  );
  expect(screen.queryByRole("button", { name: "Turn on" })).toBe(null);
});
it("retains an actionable error when enabling fails", async () => {
  state.set.mockRejectedValueOnce(new Error("Host disconnected"));
  render(
    <BuiltinPluginScreenBoundary serverId="host" id="docker">
      <span>Docker screen</span>
    </BuiltinPluginScreenBoundary>,
    { wrapper },
  );
  fireEvent.click(screen.getByRole("button", { name: "Turn on" }));
  expect((await screen.findByText("Host disconnected")).textContent).toBe("Host disconnected");
});
it("gates a feature leaf without replacing the host navigator or core screen content", () => {
  const { rerender } = render(
    <HostRouteProvider serverId="host">
      {builtinPluginScreenLayout({
        route: { name: "docker" },
        navigation: fakeNavigation(true),
        children: <span>Docker screen</span>,
      })}
    </HostRouteProvider>,
    { wrapper },
  );
  expect(screen.queryByText("Docker screen")).toBe(null);
  rerender(
    <HostRouteProvider serverId="host">
      {builtinPluginScreenLayout({
        route: { name: "workspace/[workspaceId]/index" },
        navigation: fakeNavigation(true),
        children: <span>Workspace screen</span>,
      })}
    </HostRouteProvider>,
  );
  expect(screen.getByText("Workspace screen").textContent).toBe("Workspace screen");
});

it("marks a plugin screen under another route inactive, so its polls stop (spec 47.1)", () => {
  state.enabled = true;
  function ActiveProbe() {
    return <span>{useRetainedPanelActive() ? "active" : "inactive"}</span>;
  }
  const layout = () => (
    <HostRouteProvider serverId="host">
      {builtinPluginScreenLayout({
        route: { name: "docker" },
        navigation: fakeNavigation(true),
        children: <ActiveProbe />,
      })}
    </HostRouteProvider>
  );
  const { rerender } = render(layout(), { wrapper });
  expect(screen.getByText("active").textContent).toBe("active");
  state.focused = false;
  rerender(layout());
  expect(screen.getByText("inactive").textContent).toBe("inactive");
});
it("unmounts a screen left for five minutes and brings it back on focus", () => {
  vi.useFakeTimers();
  state.enabled = true;
  const navigation = fakeNavigation(true);
  render(
    <HostRouteProvider serverId="host">
      {builtinPluginScreenLayout({
        route: { name: "docker" },
        navigation,
        children: <span>Docker screen</span>,
      })}
    </HostRouteProvider>,
    { wrapper },
  );
  expect(screen.queryByText("Docker screen")).not.toBe(null);
  act(() => navigation.emit("blur"));
  act(() => vi.advanceTimersByTime(LEFT_SCREEN_UNMOUNT_MS - 1));
  expect(screen.queryByText("Docker screen")).not.toBe(null);
  // Coming back before the deadline restarts it.
  act(() => navigation.emit("focus"));
  act(() => navigation.emit("blur"));
  act(() => vi.advanceTimersByTime(LEFT_SCREEN_UNMOUNT_MS - 1));
  expect(screen.queryByText("Docker screen")).not.toBe(null);
  act(() => vi.advanceTimersByTime(1));
  expect(screen.queryByText("Docker screen")).toBe(null);
  act(() => navigation.emit("focus"));
  expect(screen.queryByText("Docker screen")).not.toBe(null);
});
it("keeps workspace screens mounted while they are left", () => {
  vi.useFakeTimers();
  const navigation = fakeNavigation(false);
  render(
    <HostRouteProvider serverId="host">
      {builtinPluginScreenLayout({
        route: { name: "workspace/[workspaceId]/index" },
        navigation,
        children: <span>Workspace screen</span>,
      })}
    </HostRouteProvider>,
    { wrapper },
  );
  act(() => vi.advanceTimersByTime(LEFT_SCREEN_UNMOUNT_MS * 2));
  expect(screen.queryByText("Workspace screen")).not.toBe(null);
});
it("gives a page the host of its own route inside another host's navigator", () => {
  function Host() {
    return <span>host {useHostRouteServerId()}</span>;
  }
  const page = (params: unknown) =>
    render(
      <HostRouteProvider serverId="laptop">
        {builtinPluginScreenLayout({
          route: { name: "sessions", params },
          navigation: fakeNavigation(true),
          children: <Host />,
        })}
      </HostRouteProvider>,
      { wrapper },
    );

  page({ serverId: "pc" });
  expect(screen.getByText("host pc")).toBeTruthy();
  cleanup();
  page(undefined);
  expect(screen.getByText("host laptop")).toBeTruthy();
});
