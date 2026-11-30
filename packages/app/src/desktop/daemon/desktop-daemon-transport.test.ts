import { describe, expect, it, vi } from "vitest";
import { createDesktopLocalDaemonTransportFactory } from "./desktop-daemon-transport";
import { createFakeLocalDaemonTransportRpc } from "./test-local-daemon-transport-rpc";

const LOCAL_URL = "jagentdesk+local://socket?path=%2Ftmp%2Fjagentdesk.sock";

describe("desktop-daemon-transport", () => {
  it("names the session, opens it with the target and is ready on main's open event", async () => {
    const rpc = createFakeLocalDaemonTransportRpc();
    const transportFactory = createDesktopLocalDaemonTransportFactory(rpc);
    expect(transportFactory).not.toBeNull();

    const transport = transportFactory!({ url: LOCAL_URL });
    const onOpen = vi.fn();
    transport.onOpen(onOpen);

    rpc.resolveListen(vi.fn());
    await Promise.resolve();

    const sessionId = rpc.openCalls[0]?.sessionId ?? "";
    expect(sessionId).toMatch(/^local-session-/);
    expect(rpc.openCalls[0]?.target).toEqual({
      transportType: "socket",
      transportPath: "/tmp/jagentdesk.sock",
    });
    // Main resolves the open request before its socket to the daemon is open.
    rpc.resolveRegistration();
    await Promise.resolve();
    expect(onOpen).not.toHaveBeenCalled();
    transport.send("ignored before open");
    expect(rpc.recordedSends).toEqual([]);

    rpc.emitEvent({ sessionId, kind: "open" });
    expect(onOpen).toHaveBeenCalledTimes(1);
    transport.send(new Uint8Array([1, 2, 3]));
    expect(rpc.recordedSends).toEqual([{ sessionId, binaryBase64: "AQID" }]);
  });

  it("does not start a session when listener setup finishes after close", async () => {
    const rpc = createFakeLocalDaemonTransportRpc();
    const cleanup = vi.fn();

    const transportFactory = createDesktopLocalDaemonTransportFactory(rpc);
    expect(transportFactory).not.toBeNull();

    const transport = transportFactory!({ url: LOCAL_URL });

    transport.close();

    rpc.resolveListen(cleanup);
    await Promise.resolve();
    await Promise.resolve();

    expect(rpc.openCalls).toHaveLength(0);
    expect(rpc.closedSessions).toHaveLength(1);
    expect(cleanup).toHaveBeenCalledTimes(1);
  });

  it("closes a session opened while readiness is pending", async () => {
    const rpc = createFakeLocalDaemonTransportRpc();
    const transportFactory = createDesktopLocalDaemonTransportFactory(rpc);
    expect(transportFactory).not.toBeNull();

    const transport = transportFactory!({ url: LOCAL_URL });
    rpc.resolveListen(vi.fn());
    await Promise.resolve();

    const sessionId = rpc.openCalls[0]?.sessionId ?? "";
    expect(sessionId).not.toBe("");

    transport.close();

    expect(rpc.closedSessions).toEqual([sessionId]);
  });
});
