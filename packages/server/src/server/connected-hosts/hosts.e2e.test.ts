import { afterAll, beforeAll, expect, test } from "vitest";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { createJAgentDeskApi } from "@jagentdesk/client";
import {
  createTestJAgentDeskDaemon,
  type TestJAgentDeskDaemon,
} from "../test-utils/jagentdesk-daemon.js";
import { DaemonClient } from "../test-utils/daemon-client.js";
import { once } from "node:events";
import { createServer as createTcpServer, type AddressInfo } from "node:net";
import { createHostChannelTransport } from "@jagentdesk/client/node";
import {
  decodeNetworkTunnelFrame,
  encodeNetworkTunnelFrame,
  type DecodedNetworkTunnelFrame,
} from "@jagentdesk/protocol/network-tunnel";

let a: TestJAgentDeskDaemon, b: TestJAgentDeskDaemon, ca: DaemonClient, cb: DaemonClient;
beforeAll(async () => {
  a = await createTestJAgentDeskDaemon();
  b = await createTestJAgentDeskDaemon();
  ca = new DaemonClient({
    url: `ws://127.0.0.1:${a.port}/ws`,
    appVersion: "0.9.59",
    reconnect: { enabled: false },
  });
  cb = new DaemonClient({
    url: `ws://127.0.0.1:${b.port}/ws`,
    appVersion: "0.9.59",
    reconnect: { enabled: false },
  });
  await ca.connect();
  await cb.connect();
}, 60000);
afterAll(async () => {
  await ca?.close();
  await cb?.close();
  await a?.close();
  await b?.close();
}, 30000);

test("two-sided SAS admits a daemon key, keeps it private, routes under grants and revokes the link", async () => {
  const offer = await cb.beginSasPairing();
  let bCode: string | undefined;
  const stop = cb.subscribeRawMessages((message) => {
    if (message.type === "pairing.sas.changed") bCode = message.payload.code;
  });
  const pairing = await ca.beginHostPairing({ connection: offer.link, label: "B" });
  await expect.poll(() => bCode).toBe(pairing.code);
  expect((await ca.listHosts()).hosts).toEqual([]);
  await cb.confirmSasPairing(offer.pk, true);
  const host = await ca.confirmHostPairing(pairing.transactionId, true);
  stop();
  await expect.poll(async () => (await ca.listHosts()).hosts[0]?.status).toBe("connected");
  const disk = JSON.parse(await readFile(join(a.jagentdeskHome, "hosts.json"), "utf8"));
  expect((await stat(join(a.jagentdeskHome, "hosts.json"))).mode & 0o777).toBe(0o600);
  expect(JSON.stringify(await ca.listHosts())).not.toContain(disk[0].credential.secretKey);
  const devices = await cb.pairingDeviceList();
  expect(devices.devices).toContainEqual(expect.objectContaining({ kind: "daemon" }));
  const api = createJAgentDeskApi(ca);
  const remote = await api.hosts.client(host.serverId!);
  expect(await remote.workspaces.list()).toMatchObject({ entries: [] });
  await expect(remote.hosts.list()).rejects.toMatchObject({ code: "unsupported_capability" });
  expect((await cb.listHosts()).hosts).toEqual([]);
  await remote.dispose();
  const limited = new DaemonClient({
    url: `ws://127.0.0.1:${a.port}/ws`,
    sessionPermissions: ["daemon.read"],
    reconnect: { enabled: false },
  });
  const limitedApi = createJAgentDeskApi(limited);
  try {
    await limited.connect();
    await expect(limited.updateHost(host.registrationId, { enabled: false })).rejects.toMatchObject(
      { code: "access_denied" },
    );
    const routed = await limitedApi.hosts.client(host.serverId!);
    await expect(routed.workspaces.list()).rejects.toMatchObject({ code: "access_denied" });
    await routed.dispose();
  } finally {
    await limitedApi.dispose();
    await limited.close();
  }
  await cb.pairingDeviceRevoke(devices.devices.find((d) => d.kind === "daemon")!.deviceId);
  await expect
    .poll(async () => (await ca.listHosts()).hosts[0]?.status, { timeout: 10000 })
    .toBe("error");
  await expect(api.hosts.client(host.serverId!)).rejects.toThrow();
  await ca.removeHost(host.registrationId);
  expect(JSON.parse(await readFile(join(a.jagentdeskHome, "hosts.json"), "utf8"))).toEqual([]);
  await api.dispose();
}, 45000);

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

// Paseo #11561: the desktop browser proxy reaches a routed host by running tunnel_hello over a
// host channel of the origin daemon.
test("a routed tunnel_hello through A reaches B's network tunnel and returns a full HTTP response", async () => {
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
  expect(ca.getLastServerInfoMessage()?.features?.routedNetworkTunnel).toBe(true);
  const serverId = await pairBIntoA();

  const routed = new DaemonClient({
    url: "ws://host-route/ws",
    clientId: crypto.randomUUID(),
    reconnect: { enabled: false },
    transportFactory: createHostChannelTransport(ca, serverId, crypto.randomUUID(), null),
  });
  let transport: ReturnType<ReturnType<typeof createHostChannelTransport>> | null = null;
  try {
    await routed.connect();
    expect(routed.getLastServerInfoMessage()?.features?.routedNetworkTunnel).toBe(true);
    const { ticket } = await routed.createNetworkTunnelTicket();

    // The channel opens as soon as it is created; listen before it can.
    transport = createHostChannelTransport(
      ca,
      serverId,
      crypto.randomUUID(),
      null,
    )({ url: "ws://host-route/ws" });
    const opened = new Promise<void>((resolve, reject) => {
      transport!.onOpen(resolve);
      transport!.onError(reject);
    });
    const texts: unknown[] = [];
    const frames: DecodedNetworkTunnelFrame[] = [];
    transport.onMessage((data, binary) => {
      if (binary) frames.push(decodeNetworkTunnelFrame(data as Uint8Array));
      else texts.push(JSON.parse(String(data)));
    });
    await opened;
    await transport.send(JSON.stringify({ type: "tunnel_hello", ticket }));
    await expect.poll(() => texts.length, { timeout: 10000 }).toBeGreaterThan(0);
    expect(texts[0]).toMatchObject({ type: "tunnel_ready" });

    await transport.send(
      encodeNetworkTunnelFrame({ type: "open", streamId: 1, host: "127.0.0.1", port: httpPort }),
    );
    await expect
      .poll(() => frames.some((frame) => frame.type === "opened" && frame.streamId === 1))
      .toBe(true);
    await transport.send(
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
        { timeout: 10000 },
      )
      .toBe(true);
    const response = Buffer.concat(
      frames.flatMap((frame) =>
        frame.type === "data" && frame.streamId === 1 ? [Buffer.from(frame.data)] : [],
      ),
    ).toString("utf8");
    expect(response).toContain("HTTP/1.1 200 OK");
    expect(response.endsWith(body)).toBe(true);
    expect(texts).toHaveLength(1);
  } finally {
    transport?.close();
    await routed.close();
    await new Promise<void>((resolve) => http.close(() => resolve()));
  }
}, 45000);
