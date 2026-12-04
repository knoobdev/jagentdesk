import { once } from "node:events";
import { createServer as createTcpServer, type AddressInfo } from "node:net";
import { afterAll, beforeAll, expect, test } from "vitest";
import {
  decodeNetworkTunnelFrame,
  encodeNetworkTunnelFrame,
  type DecodedNetworkTunnelFrame,
} from "@jagentdesk/protocol/network-tunnel";
import { DaemonClient } from "@jagentdesk/client/internal/daemon-client";
import { createHostChannelTransport } from "@jagentdesk/client/node";
// Test-only: the in-process daemon harness, as the CLI tests use it.
import {
  createTestJAgentDeskDaemon,
  type TestJAgentDeskDaemon,
} from "../../../../../server/src/server/test-utils/jagentdesk-daemon.js";
import { openRoutedTunnel } from "./routed-tunnel.js";

// Paseo #11561: Electron main tunnels a routed host's browser traffic through the origin daemon.
// Origin A runs on a TCP port with no password (the shape of a desktop-managed local daemon);
// B is connected to A as a host. Main's routed tunnel must carry a full HTTP exchange from B.

let a: TestJAgentDeskDaemon;
let b: TestJAgentDeskDaemon;
let ca: DaemonClient;
let cb: DaemonClient;

beforeAll(async () => {
  a = await createTestJAgentDeskDaemon();
  b = await createTestJAgentDeskDaemon();
  ca = new DaemonClient({
    url: `ws://127.0.0.1:${a.port}/ws`,
    clientId: crypto.randomUUID(),
    reconnect: { enabled: false },
  });
  cb = new DaemonClient({
    url: `ws://127.0.0.1:${b.port}/ws`,
    clientId: crypto.randomUUID(),
    reconnect: { enabled: false },
  });
  await ca.connect();
  await cb.connect();
}, 60_000);

afterAll(async () => {
  await ca?.close();
  await cb?.close();
  await a?.close();
  await b?.close();
}, 30_000);

async function pairBIntoA(): Promise<string> {
  const offer = await cb.beginSasPairing();
  let bCode: string | undefined;
  const stop = cb.subscribeRawMessages((message) => {
    if (message.type === "pairing.sas.changed") bCode = message.payload.code;
  });
  const pairing = await ca.beginHostPairing({ connection: offer.link, label: "B" });
  await expect.poll(() => bCode).toBe(pairing.code);
  await cb.confirmSasPairing(offer.pk, true);
  const host = await ca.confirmHostPairing(pairing.transactionId, true);
  stop();
  await expect.poll(async () => (await ca.listHosts()).hosts[0]?.status).toBe("connected");
  return host.serverId!;
}

test("main's routed tunnel through the origin carries an HTTP exchange from the routed host", async () => {
  const body = "hello from B through A";
  const http = createTcpServer((socket) => {
    socket.once("data", () =>
      socket.end(
        `HTTP/1.1 200 OK\r\ncontent-length: ${body.length}\r\nconnection: close\r\n\r\n${body}`,
      ),
    );
  });
  http.listen(0, "127.0.0.1");
  await once(http, "listening");
  const httpPort = (http.address() as AddressInfo).port;
  const serverId = await pairBIntoA();

  // The renderer mints the ticket on the routed host's own session (through A).
  const routed = new DaemonClient({
    url: "ws://host-route/ws",
    clientId: crypto.randomUUID(),
    reconnect: { enabled: false },
    transportFactory: createHostChannelTransport(ca, serverId, crypto.randomUUID(), null),
  });
  await routed.connect();
  const { ticket } = await routed.createNetworkTunnelTicket();
  await routed.close();

  const tunnel = await openRoutedTunnel({
    target: {
      type: "routed",
      serverId,
      originServerId: "origin-a",
      origin: { type: "directTcp", endpoint: `127.0.0.1:${a.port}` },
    },
    ticket,
    timeoutMs: 15_000,
  });
  const frames: DecodedNetworkTunnelFrame[] = [];
  tunnel.onBinary((bytes) => frames.push(decodeNetworkTunnelFrame(bytes)));
  try {
    expect(tunnel.ready.maxFramePayloadBytes).toBeGreaterThan(0);
    await tunnel.sendBinary(
      encodeNetworkTunnelFrame({ type: "open", streamId: 1, host: "127.0.0.1", port: httpPort }),
    );
    await expect
      .poll(() => frames.some((frame) => frame.type === "opened" && frame.streamId === 1))
      .toBe(true);
    await tunnel.sendBinary(
      encodeNetworkTunnelFrame({
        type: "data",
        streamId: 1,
        data: new TextEncoder().encode("GET / HTTP/1.1\r\nHost: localhost\r\n\r\n"),
      }),
    );
    await expect
      .poll(
        () =>
          frames.some(
            (frame) =>
              (frame.type === "half_close" || frame.type === "close") && frame.streamId === 1,
          ),
        { timeout: 10_000 },
      )
      .toBe(true);
    const response = Buffer.concat(
      frames.flatMap((frame) =>
        frame.type === "data" && frame.streamId === 1 ? [Buffer.from(frame.data)] : [],
      ),
    ).toString("utf8");
    expect(response).toContain("HTTP/1.1 200 OK");
    expect(response.endsWith(body)).toBe(true);
  } finally {
    tunnel.close();
    await new Promise<void>((resolve) => http.close(() => resolve()));
  }
}, 60_000);

test("a used ticket is refused with the daemon's tunnel_error", async () => {
  const serverId = (await ca.listHosts()).hosts[0]!.serverId!;
  await expect(
    openRoutedTunnel({
      target: {
        type: "routed",
        serverId,
        originServerId: "origin-a",
        origin: { type: "directTcp", endpoint: `127.0.0.1:${a.port}` },
      },
      ticket: "not-a-ticket",
      timeoutMs: 15_000,
    }),
  ).rejects.toMatchObject({ name: "TunnelHandshakeError", code: "invalid_ticket" });
}, 60_000);
