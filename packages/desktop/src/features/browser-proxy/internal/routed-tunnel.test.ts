import { describe, expect, it } from "vitest";
import { originWebSocketTarget } from "./routed-tunnel.js";
import { originTargetsEqual } from "./target.js";

describe("routed browser proxy origin (Paseo #11561)", () => {
  it("dials a direct TCP origin by URL and the local daemon through its socket or pipe", () => {
    expect(originWebSocketTarget({ type: "directTcp", endpoint: "10.0.0.5:6768" })).toEqual({
      url: "ws://10.0.0.5:6768/ws",
    });
    expect(
      originWebSocketTarget({ type: "directTcp", endpoint: "host.test:443", useTls: true }),
    ).toEqual({ url: "wss://host.test/ws" });
    expect(originWebSocketTarget({ type: "directSocket", path: "/tmp/jagentdesk.sock" })).toEqual({
      url: "ws://localhost/ws",
      socketPath: "/tmp/jagentdesk.sock",
    });
    expect(originWebSocketTarget({ type: "directPipe", path: "\\\\.\\pipe\\jagentdesk" })).toEqual({
      url: "ws://localhost/ws",
      socketPath: "\\\\.\\pipe\\jagentdesk",
    });
  });

  it("treats a changed origin address or password as a new target", () => {
    const tcp = { type: "directTcp", endpoint: "10.0.0.5:6768", password: "a" } as const;
    expect(originTargetsEqual(tcp, { ...tcp })).toBe(true);
    expect(originTargetsEqual(tcp, { ...tcp, password: "b" })).toBe(false);
    expect(originTargetsEqual(tcp, { ...tcp, useTls: true })).toBe(false);
    expect(
      originTargetsEqual({ type: "directSocket", path: "/a" }, { type: "directPipe", path: "/a" }),
    ).toBe(false);
  });
});
