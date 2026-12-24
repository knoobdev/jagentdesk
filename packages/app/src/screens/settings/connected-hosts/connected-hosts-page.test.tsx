/**
 * @vitest-environment jsdom
 */
import { i18n as testI18n } from "@/i18n/i18next";
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { HostDirectory, HostSummary } from "@jagentdesk/protocol/hosts";
import type { SessionOutboundMessage } from "@jagentdesk/protocol/messages";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HostProfile } from "@/types/host-connection";
import { HostConnectedHostsPage } from "./connected-hosts-page";

void testI18n;

const SERVER_A = "srv_a";

const runtime = vi.hoisted(() => ({
  connected: true,
  supported: true,
  clients: new Map<string, unknown>(),
  snapshots: new Map<string, unknown>(),
  profiles: [] as unknown[],
  dialogs: [] as unknown[],
  confirmAnswer: true,
}));

vi.mock("@/runtime/host-runtime", () => ({
  useHostRuntimeClient: (serverId: string) => runtime.clients.get(serverId) ?? null,
  useHostRuntimeIsConnected: () => runtime.connected,
  useHostRuntimeSnapshot: (serverId: string) => runtime.snapshots.get(serverId) ?? null,
  useHosts: () => runtime.profiles,
  getHostRuntimeStore: () => ({
    getSnapshot: (serverId: string) => runtime.snapshots.get(serverId) ?? null,
  }),
}));

vi.mock("@/runtime/host-features", () => ({
  useHostFeature: () => runtime.supported,
}));

vi.mock("@/utils/confirm-dialog", () => ({
  confirmDialog: async (input: unknown) => {
    runtime.dialogs.push(input);
    return runtime.confirmAnswer;
  },
}));

// The real Switch animates its track colours through Reanimated, which jsdom cannot resolve.
vi.mock("@/components/ui/switch", () => ({
  Switch: ({
    value,
    onValueChange,
    disabled,
    accessibilityLabel,
    testID,
  }: {
    value: boolean;
    onValueChange?: (next: boolean) => void;
    disabled?: boolean;
    accessibilityLabel?: string;
    testID?: string;
  }) =>
    React.createElement("div", {
      role: "switch",
      "aria-checked": value ? "true" : "false",
      "aria-disabled": disabled ? "true" : undefined,
      "aria-label": accessibilityLabel,
      "data-testid": testID,
      onClick: () => {
        if (!disabled) onValueChange?.(!value);
      },
    }),
}));

vi.mock("@/pairing/use-sas-keyboard", () => ({
  useSasKeyboard: () => () => {},
}));

function summary(overrides: Partial<HostSummary>): HostSummary {
  return {
    registrationId: "hst_1",
    serverId: "srv_b",
    label: "PC",
    source: { id: "src", key: "key" },
    metadata: {},
    enabled: true,
    status: "connected",
    targetDescription: "127.0.0.1:7001",
    lastOnlineAt: null,
    nextRetryAt: null,
    error: null,
    ...overrides,
  };
}

function rpcError(code: string, message: string) {
  return Object.assign(new Error(`${message} code=${code}`), { code, userMessage: message });
}

interface DirectoryObserver {
  snapshot(value: HostDirectory & { subscriptionId: string }): void;
  update(message: SessionOutboundMessage): void;
}

/** Host A: a `hosts.list { observe }` subscription plus the mutations the page sends. */
function createManager(initial: HostSummary[], options: { listError?: Error } = {}) {
  let directory: HostDirectory = { self: { serverId: SERVER_A, label: "Desk" }, hosts: initial };
  const observers = new Set<DirectoryObserver>();
  const ready = options.listError
    ? Promise.reject(options.listError)
    : Promise.resolve({ ...directory, subscriptionId: "sub" });
  void ready.catch(() => undefined);
  const client = {
    observeHosts: vi.fn(() => ({
      subscriptionId: "sub",
      ready,
      subscribe(observer: DirectoryObserver) {
        observers.add(observer);
        return () => observers.delete(observer);
      },
      release: vi.fn(async () => {}),
    })),
    updateHost: vi.fn(async (registrationId: string, patch: Partial<HostSummary>) => {
      const host = directory.hosts.find((entry) => entry.registrationId === registrationId)!;
      const next = {
        ...host,
        ...patch,
        ...(patch.enabled === false ? { status: "disabled" as const } : {}),
      };
      return next;
    }),
    removeHost: vi.fn(async () => {}),
    beginHostPairing: vi.fn(async () => ({
      transactionId: "tx_1",
      code: "123456",
      expiresAt: Date.now() + 120_000,
    })),
    confirmHostPairing: vi.fn(async (_transactionId: string, accepted: boolean) => {
      if (!accepted) throw rpcError("host_error", "Host operation failed.");
      return summary({ registrationId: "hst_new", label: "PC" });
    }),
    emit(hosts: HostSummary[]) {
      directory = { ...directory, hosts };
      for (const observer of observers)
        observer.update({
          type: "hosts.changed",
          payload: { subscriptionId: "sub", directory },
        } as SessionOutboundMessage);
    },
  };
  return client;
}

/** Host B as this app reaches it: a pairing attempt whose code A also gets. */
function createTarget(code = "123456") {
  const listeners = new Set<(message: SessionOutboundMessage) => void>();
  const client = {
    isConnected: true,
    subscribeRawMessages: (handler: (message: SessionOutboundMessage) => void) => {
      listeners.add(handler);
      return () => listeners.delete(handler);
    },
    beginSasPairing: vi.fn(async () => {
      queueMicrotask(() => {
        for (const listener of listeners)
          listener({
            type: "pairing.sas.changed",
            payload: { pk: "pk_b", state: "comparing", kind: "daemon", code },
          } as SessionOutboundMessage);
      });
      return { link: "jagentdesk://pair?b", pk: "pk_b", expiresAt: Date.now() + 120_000 };
    }),
    confirmSasPairing: vi.fn(async () => ({})),
  };
  return client;
}

function profile(serverId: string, label: string, type: "directTcp" | "routed"): HostProfile {
  return {
    serverId,
    label,
    appearance: {} as HostProfile["appearance"],
    lifecycle: {},
    connections: [
      type === "routed"
        ? { id: `via:${SERVER_A}`, type: "routed", originServerId: SERVER_A }
        : { id: "tcp", type: "directTcp", endpoint: "127.0.0.1:7002" },
    ] as HostProfile["connections"],
    preferredConnectionId: null,
    createdAt: "2026-12-24T00:00:00.000Z",
    updatedAt: "2026-12-24T00:00:00.000Z",
  };
}

function renderPage(manager: ReturnType<typeof createManager>) {
  runtime.clients.set(SERVER_A, manager);
  return render(<HostConnectedHostsPage serverId={SERVER_A} />);
}

function buttons() {
  return screen.queryAllByRole("button");
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  runtime.connected = true;
  runtime.supported = true;
  runtime.clients.clear();
  runtime.snapshots.clear();
  runtime.profiles = [profile(SERVER_A, "Desk", "directTcp")];
  runtime.dialogs = [];
  runtime.confirmAnswer = true;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("HostConnectedHostsPage", () => {
  it("shows the empty state with one Add host button", async () => {
    renderPage(createManager([]));
    expect(await screen.findByText("No connected hosts yet")).toBeDefined();
    expect(
      screen.getByText(
        "Add a host to let agents on this daemon work with agents on another workstation.",
      ),
    ).toBeDefined();
    expect(buttons().map((button) => button.textContent)).toEqual(["Add host"]);
  });

  it("shows only the hint and no controls without daemon.manage", async () => {
    const manager = createManager([], {
      // What the daemon's session gate answers (server session.ts).
      listError: rpcError("access_denied", "Session is not authorized for hosts.list.request"),
    });
    renderPage(manager);
    expect(await screen.findByText("This device cannot manage hosts on this daemon")).toBeDefined();
    expect(buttons()).toHaveLength(0);
    expect(screen.queryAllByRole("switch")).toHaveLength(0);
    expect(manager.updateHost).not.toHaveBeenCalled();
    expect(manager.removeHost).not.toHaveBeenCalled();
    expect(manager.beginHostPairing).not.toHaveBeenCalled();
  });

  it("maps every status to its chip and shows the error message", async () => {
    const statuses: HostSummary["status"][] = [
      "connected",
      "online",
      "connecting",
      "offline",
      "outdated",
      "disabled",
      "error",
    ];
    renderPage(
      createManager(
        statuses.map((status, index) =>
          summary({
            registrationId: `hst_${status}`,
            serverId: `srv_${index}`,
            label: `Host ${status}`,
            status,
            error:
              status === "error" ? { code: "authentication_failed", message: "Revoked" } : null,
          }),
        ),
      ),
    );
    await screen.findByText("Host connected");
    for (const [status, chip] of [
      ["connected", "Connected"],
      ["online", "Connected"],
      ["connecting", "Connecting"],
      ["offline", "Offline"],
      ["outdated", "Outdated"],
      ["disabled", "Disabled"],
      ["error", "Error"],
    ] as const) {
      const row = screen.getByTestId(`connected-host-status-hst_${status}`);
      expect(row.textContent).toContain(chip);
    }
    expect(screen.getByTestId("connected-host-error-hst_error").textContent).toBe("Revoked");
    expect(screen.getByTestId("connected-host-detail-hst_connected").textContent).toBe(
      "srv_0 · 127.0.0.1:7001",
    );
  });

  it("follows hosts.changed", async () => {
    const manager = createManager([summary({})]);
    renderPage(manager);
    await screen.findByText("PC");
    act(() => manager.emit([summary({ label: "Studio" })]));
    expect(await screen.findByText("Studio")).toBeDefined();
  });

  it("turns a host off with the Enabled switch", async () => {
    const manager = createManager([summary({})]);
    renderPage(manager);
    fireEvent.click(await screen.findByTestId("connected-host-enabled-hst_1"));
    await waitFor(() =>
      expect(manager.updateHost).toHaveBeenCalledWith("hst_1", { enabled: false }),
    );
    expect((await screen.findByTestId("connected-host-status-hst_1")).textContent).toContain(
      "Disabled",
    );
  });

  it("renames a host", async () => {
    const manager = createManager([summary({})]);
    renderPage(manager);
    fireEvent.click(await screen.findByText("Rename"));
    expect(
      (screen.getByTestId("connected-host-rename-input-hst_1") as HTMLInputElement).value,
    ).toBe("PC");
    fireEvent.change(screen.getByTestId("connected-host-rename-input-hst_1"), {
      target: { value: " Studio " },
    });
    fireEvent.click(screen.getByText("Save"));
    await waitFor(() =>
      expect(manager.updateHost).toHaveBeenCalledWith("hst_1", { label: "Studio" }),
    );
    expect(await screen.findByText("Studio")).toBeDefined();
  });

  it("removes a host after the confirmation dialog", async () => {
    const manager = createManager([summary({})]);
    renderPage(manager);
    fireEvent.click(await screen.findByText("Remove"));
    await waitFor(() => expect(manager.removeHost).toHaveBeenCalledWith("hst_1"));
    expect(runtime.dialogs).toEqual([
      {
        title: "Remove PC?",
        message:
          "Agents and workspaces on PC keep running. This host's saved key is deleted from this daemon.",
        confirmLabel: "Remove",
        cancelLabel: "Cancel",
        destructive: true,
      },
    ]);
    await waitFor(() => expect(screen.queryByTestId("connected-host-hst_1")).toBeNull());
  });

  it("keeps the host when the remove dialog is cancelled", async () => {
    runtime.confirmAnswer = false;
    const manager = createManager([summary({})]);
    renderPage(manager);
    fireEvent.click(await screen.findByText("Remove"));
    await waitFor(() => expect(runtime.dialogs).toHaveLength(1));
    expect(manager.removeHost).not.toHaveBeenCalled();
  });

  it("adds a host: pairing link, code comparison, Codes match", async () => {
    const manager = createManager([]);
    renderPage(manager);
    fireEvent.click(await screen.findByText("Add host"));
    expect(
      screen.getByText("Paste a pairing link from the other host's Pair a device screen"),
    ).toBeDefined();
    fireEvent.change(screen.getByLabelText("Pairing link"), {
      target: { value: " jagentdesk://pair?x " },
    });
    fireEvent.change(screen.getByLabelText("Label"), { target: { value: "PC" } });
    fireEvent.click(screen.getByText("Continue"));
    expect((await screen.findByTestId("connected-hosts-code")).textContent).toBe("123 456");
    expect(manager.beginHostPairing).toHaveBeenCalledWith({
      connection: "jagentdesk://pair?x",
      label: "PC",
    });
    expect(screen.getByText("Compare this code with the one shown on PC")).toBeDefined();
    fireEvent.click(screen.getByText("Codes match"));
    await waitFor(() => expect(manager.confirmHostPairing).toHaveBeenCalledWith("tx_1", true));
    expect(await screen.findByTestId("connected-host-hst_new")).toBeDefined();
  });

  it("uses the other-host hint when the label is empty", async () => {
    renderPage(createManager([]));
    fireEvent.click(await screen.findByText("Add host"));
    fireEvent.change(screen.getByLabelText("Pairing link"), { target: { value: "link" } });
    fireEvent.click(screen.getByText("Continue"));
    expect(
      await screen.findByText("Compare this code with the one shown on the other host"),
    ).toBeDefined();
  });

  it("cancels the transaction from the code comparison", async () => {
    const manager = createManager([]);
    renderPage(manager);
    fireEvent.click(await screen.findByText("Add host"));
    fireEvent.change(screen.getByLabelText("Pairing link"), { target: { value: "link" } });
    fireEvent.click(screen.getByText("Continue"));
    await screen.findByTestId("connected-hosts-code");
    fireEvent.click(screen.getByText("Cancel"));
    await waitFor(() => expect(manager.confirmHostPairing).toHaveBeenCalledWith("tx_1", false));
    expect(screen.getByTestId("connected-hosts-add-form")).toBeDefined();
  });

  it("cancels the transaction when the page is left during the comparison", async () => {
    const manager = createManager([]);
    const view = renderPage(manager);
    fireEvent.click(await screen.findByText("Add host"));
    fireEvent.change(screen.getByLabelText("Pairing link"), { target: { value: "link" } });
    fireEvent.click(screen.getByText("Continue"));
    await screen.findByTestId("connected-hosts-code");
    view.unmount();
    expect(manager.confirmHostPairing).toHaveBeenCalledWith("tx_1", false);
  });

  it("goes back to the form when the comparison expires", async () => {
    const manager = createManager([]);
    manager.beginHostPairing.mockResolvedValueOnce({
      transactionId: "tx_1",
      code: "123456",
      expiresAt: Date.now() + 50,
    });
    renderPage(manager);
    fireEvent.click(await screen.findByText("Add host"));
    fireEvent.change(screen.getByLabelText("Pairing link"), { target: { value: "link" } });
    fireEvent.click(screen.getByText("Continue"));
    await screen.findByTestId("connected-hosts-code");
    expect(await screen.findByText("Pairing expired")).toBeDefined();
    expect(manager.confirmHostPairing).toHaveBeenCalledWith("tx_1", false);
    expect(screen.getByTestId("connected-hosts-add-form")).toBeDefined();
    // The form comes back with what was typed.
    expect((screen.getByLabelText("Pairing link") as HTMLInputElement).value).toBe("link");
  });

  it.each([
    ["invalid_connection", "Invalid pairing link"],
    ["resource_limit", "Remove a host before adding another."],
    ["server_id_mismatch", "Use --replace-identity after verifying the destination"],
  ])("keeps the form and its input on %s", async (code, shown) => {
    const manager = createManager([]);
    manager.beginHostPairing.mockRejectedValueOnce(
      rpcError(code, code === "server_id_mismatch" ? shown : "daemon text"),
    );
    renderPage(manager);
    fireEvent.click(await screen.findByText("Add host"));
    fireEvent.change(screen.getByLabelText("Pairing link"), { target: { value: "bad link" } });
    fireEvent.click(screen.getByText("Continue"));
    expect(await screen.findByText(shown)).toBeDefined();
    expect((screen.getByLabelText("Pairing link") as HTMLInputElement).value).toBe("bad link");
  });

  it("lists only directly reached, unregistered hosts under Hosts in this app", async () => {
    runtime.profiles = [
      profile(SERVER_A, "Desk", "directTcp"),
      profile("srv_b", "Laptop", "directTcp"),
      profile("srv_c", "Routed", "routed"),
      profile("srv_d", "Saved", "directTcp"),
    ];
    runtime.snapshots.set("srv_b", {
      connectionStatus: "online",
      activeConnection: { type: "directTcp", endpoint: "127.0.0.1:7002", display: "x" },
    });
    renderPage(createManager([summary({ serverId: "srv_d", label: "Saved" })]));
    await screen.findByText("Hosts in this app");
    expect(screen.getByTestId("connected-hosts-in-app-srv_b")).toBeDefined();
    expect(screen.queryByTestId("connected-hosts-in-app-srv_c")).toBeNull();
    expect(screen.queryByTestId("connected-hosts-in-app-srv_d")).toBeNull();
    expect(screen.queryByTestId(`connected-hosts-in-app-${SERVER_A}`)).toBeNull();
  });

  it("hides the group when no host can be linked", async () => {
    renderPage(createManager([]));
    await screen.findByText("No connected hosts yet");
    expect(screen.queryByText("Hosts in this app")).toBeNull();
  });

  it("disables Link for an offline host", async () => {
    runtime.profiles = [
      profile(SERVER_A, "Desk", "directTcp"),
      profile("srv_b", "Laptop", "directTcp"),
    ];
    runtime.snapshots.set("srv_b", { connectionStatus: "offline", activeConnection: null });
    renderPage(createManager([]));
    expect(await screen.findByText("Host is offline")).toBeDefined();
    const button = screen.getByTestId("connected-hosts-link-srv_b");
    expect(button.getAttribute("aria-disabled")).toBe("true");
  });

  it("links a host in one tap after one dialog", async () => {
    runtime.profiles = [
      profile(SERVER_A, "Desk", "directTcp"),
      profile("srv_b", "Laptop", "directTcp"),
    ];
    const target = createTarget();
    runtime.snapshots.set("srv_b", {
      connectionStatus: "online",
      activeConnection: { type: "directTcp", endpoint: "127.0.0.1:7002", display: "x" },
      client: target,
    });
    const manager = createManager([]);
    manager.confirmHostPairing.mockImplementation(async (_id: string, accepted: boolean) => {
      if (!accepted) throw rpcError("host_error", "cancelled");
      const host = summary({ registrationId: "hst_b", serverId: "srv_b", label: "Laptop" });
      manager.emit([host]);
      return host;
    });
    renderPage(manager);
    fireEvent.click(await screen.findByTestId("connected-hosts-link-srv_b"));
    await waitFor(() => expect(manager.confirmHostPairing).toHaveBeenCalledWith("tx_1", true));
    expect(runtime.dialogs).toEqual([
      {
        title: "Link Laptop to Desk?",
        message: "Agents on Desk and devices paired with Desk will be able to control Laptop.",
        confirmLabel: "Link",
        cancelLabel: "Cancel",
      },
    ]);
    expect(target.beginSasPairing).toHaveBeenCalledWith({ purpose: "host-link" });
    expect(target.confirmSasPairing).toHaveBeenCalledWith("pk_b", true);
    expect(manager.beginHostPairing).toHaveBeenCalledWith({
      connection: "jagentdesk://pair?b",
      label: "Laptop",
    });
    expect(await screen.findByTestId("connected-host-hst_b")).toBeDefined();
    await waitFor(() => expect(screen.queryByText("Hosts in this app")).toBeNull());
    expect(screen.queryByTestId("connected-hosts-code")).toBeNull();
  });

  it("shows the mismatch error and keeps Link", async () => {
    runtime.profiles = [
      profile(SERVER_A, "Desk", "directTcp"),
      profile("srv_b", "Laptop", "directTcp"),
    ];
    const target = createTarget("999999");
    runtime.snapshots.set("srv_b", {
      connectionStatus: "online",
      activeConnection: { type: "directTcp", endpoint: "127.0.0.1:7002", display: "x" },
      client: target,
    });
    const manager = createManager([]);
    renderPage(manager);
    fireEvent.click(await screen.findByTestId("connected-hosts-link-srv_b"));
    expect(
      await screen.findByText("The verification codes did not match. Nothing was linked."),
    ).toBeDefined();
    expect(target.confirmSasPairing).toHaveBeenCalledWith("pk_b", false);
    expect(manager.confirmHostPairing).toHaveBeenCalledWith("tx_1", false);
    expect(screen.getByTestId("connected-hosts-link-srv_b")).toBeDefined();
  });

  it("does nothing on B before the Link dialog is confirmed", async () => {
    runtime.confirmAnswer = false;
    runtime.profiles = [
      profile(SERVER_A, "Desk", "directTcp"),
      profile("srv_b", "Laptop", "directTcp"),
    ];
    const target = createTarget();
    runtime.snapshots.set("srv_b", {
      connectionStatus: "online",
      activeConnection: { type: "directTcp", endpoint: "127.0.0.1:7002", display: "x" },
      client: target,
    });
    renderPage(createManager([]));
    fireEvent.click(await screen.findByTestId("connected-hosts-link-srv_b"));
    await waitFor(() => expect(runtime.dialogs).toHaveLength(1));
    expect(target.beginSasPairing).not.toHaveBeenCalled();
  });

  it("asks for a host update when the daemon has no connected hosts", () => {
    runtime.supported = false;
    renderPage(createManager([]));
    expect(screen.getByText("Update this host to manage connected hosts here.")).toBeDefined();
  });
});
