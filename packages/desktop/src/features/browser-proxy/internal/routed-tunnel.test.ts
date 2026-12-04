import { describe, expect, it } from "vitest";
import { originWebSocketTarget } from "./routed-tunnel.js";
import { browserProxyTargetsEqual } from "./target.js";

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
    const routed = (origin: object) =>
      ({ type: "routed", serverId: "b", originServerId: "a", origin }) as Parameters<
        typeof browserProxyTargetsEqual
      >[0];
    const tcp = { type: "directTcp", endpoint: "10.0.0.5:6768", password: "a" };
    expect(browserProxyTargetsEqual(routed(tcp), routed({ ...tcp }))).toBe(true);
    expect(browserProxyTargetsEqual(routed(tcp), routed({ ...tcp, password: "b" }))).toBe(false);
    expect(browserProxyTargetsEqual(routed(tcp), routed({ ...tcp, useTls: true }))).toBe(false);
    expect(
      browserProxyTargetsEqual(
        routed({ type: "directSocket", path: "/a" }),
        routed({ type: "directPipe", path: "/a" }),
      ),
    ).toBe(false);
  });
});
