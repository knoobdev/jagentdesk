import { expect, test } from "vitest";
import { hostTransportSpecsEqual, parseHostTarget, parseHostTransportSpec } from "./host-target.js";
const link = (ip: string) =>
  `jagentdesk://pair#${Buffer.from(JSON.stringify({ v: 1, serverId: "srv_destination", host: "", ip, port: 8765, pk: "public-key" })).toString("base64url")}`;
test("daemon connectors admit paired loopback and tailnet paths only", () => {
  expect(parseHostTarget(link("127.0.0.1"))).toMatchObject({
    via: "local",
    url: "ws://127.0.0.1:8765/ws?paired=1",
  });
  expect(parseHostTarget(link("100.64.12.9"))).toMatchObject({ via: "tailnet" });
  for (const target of [
    "ssh://localhost",
    "ws://localhost",
    "tcp://localhost:8765",
    link("100.1.2.3"),
    link("192.168.1.2"),
    link("8.8.8.8"),
  ])
    expect(() => parseHostTarget(target)).toThrow("pairing link");
});

test("host transport specs survive IPC and reject malformed input (Paseo #11577)", () => {
  const routed = {
    type: "routed",
    serverId: "srv_b",
    originServerId: "srv_a",
    origin: { type: "directTcp", endpoint: "10.0.0.5:6768", password: "pw" },
  } as const;
  expect(parseHostTransportSpec(JSON.parse(JSON.stringify(routed)))).toEqual(routed);
  expect(
    parseHostTransportSpec({
      type: "relay",
      serverId: "srv_r",
      relayEndpoint: "relay.test:443",
      daemonPublicKeyB64: "key",
      minimumSecurityMode: "protected",
    }),
  ).toMatchObject({ type: "relay", minimumSecurityMode: "protected" });
  expect(parseHostTransportSpec({ type: "directTcp", endpoint: " " })).toBeNull();
  expect(parseHostTransportSpec({ ...routed, origin: { type: "relay" } })).toBeNull();
  expect(parseHostTransportSpec({ type: "ssh", host: "h" })).toBeNull();
  expect(parseHostTransportSpec("tcp://h:1")).toBeNull();
});

test("host transport spec equality follows what the tunnel dials", () => {
  const socket = {
    type: "routed",
    serverId: "srv_b",
    originServerId: "srv_a",
    origin: { type: "directSocket", path: "/tmp/a.sock" },
  } as const;
  expect(hostTransportSpecsEqual(socket, { ...socket })).toBe(true);
  expect(
    hostTransportSpecsEqual(socket, {
      ...socket,
      origin: { type: "directPipe", path: "/tmp/a.sock" },
    }),
  ).toBe(false);
  expect(
    hostTransportSpecsEqual(
      { type: "directTcp", endpoint: "h:1" },
      { type: "directTcp", endpoint: "h:1", useTls: false },
    ),
  ).toBe(true);
  expect(hostTransportSpecsEqual({ type: "directTcp", endpoint: "h:1" }, socket)).toBe(false);
});
