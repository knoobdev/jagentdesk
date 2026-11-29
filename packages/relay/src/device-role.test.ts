import { describe, expect, it, vi } from "vitest";
import nacl from "tweetnacl";
import relayWorker, { RelayDurableObject } from "./cloudflare-adapter.js";
import {
  MAX_RELAY_CONNECTS_PER_IP_PER_MINUTE,
  MAX_RELAY_DEVICE_CONNECTS_PER_IP_PER_MINUTE,
  MAX_RELAY_CLIENTS_PER_SERVER,
  MAX_RELAY_DEVICE_FRAME_BYTES,
  MAX_RELAY_DEVICES_PER_SERVER,
  RELAY_CLOSE_FRAME_TOO_LARGE,
  RELAY_CLOSE_TOO_MANY_DEVICES,
} from "./limits.js";
import { encodeRelayAuth, relayChallengeMessage } from "./ownership.js";

// Spec 45 / docs/remote-devices-protocol.md: role=device sockets ride the client data path,
// count separately from the 16 app clients, and carry dev_ connection ids.

type DurableObjectStateArg = ConstructorParameters<typeof RelayDurableObject>[0];
type RelayEnvArg = Parameters<typeof relayWorker.fetch>[1];
type MockSocket = WebSocket & {
  send: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
};

function createMockSocket(attachment: unknown = null): MockSocket {
  let stored = attachment;
  return {
    send: vi.fn(),
    close: vi.fn(),
    serializeAttachment: vi.fn((value: unknown) => {
      stored = value;
    }),
    deserializeAttachment: vi.fn(() => stored),
  } as unknown as MockSocket;
}

function createMockState() {
  const socketsByTag = new Map<string, WebSocket[]>();
  const storage = new Map<string, unknown>();
  const state = {
    storage: {
      get: vi.fn(async (key: string) => storage.get(key) ?? undefined),
      put: vi.fn(async (key: string, value: unknown) => {
        storage.set(key, value);
      }),
      delete: vi.fn(async (key: string) => storage.delete(key)),
      setAlarm: vi.fn(async () => undefined),
      deleteAlarm: vi.fn(async () => undefined),
    },
    acceptWebSocket: vi.fn((ws: WebSocket, tags: string[] = []) => {
      for (const tag of tags) socketsByTag.set(tag, [...(socketsByTag.get(tag) ?? []), ws]);
    }),
    getWebSockets: vi.fn((tag?: string): WebSocket[] => {
      if (!tag) return Array.from(new Set([...socketsByTag.values()].flat()));
      return socketsByTag.get(tag) ?? [];
    }),
  };
  return {
    state: state as unknown as DurableObjectStateArg,
    setTagSockets: (tag: string, sockets: WebSocket[]) => socketsByTag.set(tag, sockets),
  };
}

async function connect(relay: RelayDurableObject, url: string): Promise<MockSocket> {
  const serverWs = createMockSocket();
  const clientWs = createMockSocket();
  const previous = (globalThis as { WebSocketPair?: unknown }).WebSocketPair;
  (globalThis as { WebSocketPair?: unknown }).WebSocketPair = class {
    [index: number]: WebSocket;
    constructor() {
      this[0] = clientWs;
      this[1] = serverWs;
    }
  };
  try {
    await relay.fetch(new Request(url, { headers: { Upgrade: "websocket" } })).catch(() => {});
  } finally {
    (globalThis as { WebSocketPair?: unknown }).WebSocketPair = previous;
  }
  return serverWs;
}

function signBytes(text: string): Uint8Array {
  const HostUint8Array = Object.getPrototypeOf(nacl.sign.keyPair().publicKey)
    .constructor as unknown as Uint8ArrayConstructor;
  return new HostUint8Array(new TextEncoder().encode(text));
}

async function authenticate(
  relay: RelayDurableObject,
  ws: MockSocket,
  serverId: string,
  keys: nacl.SignKeyPair,
) {
  const raw = ws.send.mock.calls
    .map((c) => String(c[0]))
    .find((t) => t.includes("relay_challenge"));
  const { nonce } = JSON.parse(raw!) as { nonce: string };
  const signature = nacl.sign.detached(
    signBytes(relayChallengeMessage(serverId, nonce)),
    keys.secretKey,
  );
  await relay.webSocketMessage(ws, JSON.stringify(encodeRelayAuth(keys.publicKey, signature)));
}

const DEVICE_ID = "dev_AAAAAAAAAAAAAAAAAAAAAA";

describe("relay device role", () => {
  it("rejects role=device without a dev_ connection id, and dev_ ids on role=client", async () => {
    const relay = new RelayDurableObject(createMockState().state);
    const bad = await relay.fetch(
      new Request("https://relay.test/ws?role=device&serverId=s&connectionId=c1&v=2", {
        headers: { Upgrade: "websocket" },
      }),
    );
    expect(bad.status).toBe(400);
    const reserved = await relay.fetch(
      new Request(`https://relay.test/ws?role=client&serverId=s&connectionId=${DEVICE_ID}&v=2`, {
        headers: { Upgrade: "websocket" },
      }),
    );
    expect(reserved.status).toBe(400);
  });

  it("routes device frames both ways through the daemon data socket", async () => {
    const relay = new RelayDurableObject(createMockState().state);
    const keys = nacl.sign.keyPair();
    const control = await connect(relay, "https://relay.test/ws?role=server&serverId=s&v=2");
    await authenticate(relay, control, "s", keys);
    const device = await connect(
      relay,
      `https://relay.test/ws?role=device&serverId=s&connectionId=${DEVICE_ID}&v=2`,
    );
    expect(control.send).toHaveBeenCalledWith(
      JSON.stringify({ type: "connected", connectionId: DEVICE_ID }),
    );
    await relay.webSocketMessage(device, "early");
    const data = await connect(
      relay,
      `https://relay.test/ws?role=server&serverId=s&connectionId=${DEVICE_ID}&v=2`,
    );
    await authenticate(relay, data, "s", keys);
    expect(data.send).toHaveBeenCalledWith("early");
    await relay.webSocketMessage(data, "reply");
    expect(device.send).toHaveBeenCalledWith("reply");
  });

  it("does not count devices against the app client limit", async () => {
    const { state, setTagSockets } = createMockState();
    setTagSockets(
      "client",
      Array.from({ length: MAX_RELAY_CLIENTS_PER_SERVER }, () => createMockSocket()),
    );
    const relay = new RelayDurableObject(state);
    const device = await connect(
      relay,
      `https://relay.test/ws?role=device&serverId=s&connectionId=${DEVICE_ID}&v=2`,
    );
    expect(device.close).not.toHaveBeenCalled();
  });

  it("closes the device over the per-server device limit with 4430", async () => {
    const { state, setTagSockets } = createMockState();
    setTagSockets(
      "device",
      Array.from({ length: MAX_RELAY_DEVICES_PER_SERVER }, () => createMockSocket()),
    );
    const relay = new RelayDurableObject(state);
    const device = await connect(
      relay,
      `https://relay.test/ws?role=device&serverId=s&connectionId=${DEVICE_ID}&v=2`,
    );
    expect(device.close).toHaveBeenCalledWith(RELAY_CLOSE_TOO_MANY_DEVICES, expect.any(String));
  });

  it("closes a device connection frame over 12 MiB with 4009", async () => {
    const relay = new RelayDurableObject(createMockState().state);
    const device = createMockSocket({
      role: "device",
      version: "2",
      connectionId: DEVICE_ID,
      serverId: "s",
      createdAt: Date.now(),
      lastActivityAt: Date.now(),
      authState: "ok",
    });
    await relay.webSocketMessage(device, new ArrayBuffer(MAX_RELAY_DEVICE_FRAME_BYTES + 1));
    expect(device.close).toHaveBeenCalledWith(RELAY_CLOSE_FRAME_TOO_LARGE, expect.any(String));
  });
});

describe("relay device setup codes", () => {
  const link = "jagentdesk://device-pair#eyJ2IjoxfQ";

  it("stores a link under a code, serves it, refuses a second writer, expires it", async () => {
    const relay = new RelayDurableObject(createMockState().state);
    const url = "https://relay.test/device-pair/ABCD2345";
    const put = (body: unknown) =>
      relay.fetch(new Request(url, { method: "PUT", body: JSON.stringify(body) }));
    expect((await relay.fetch(new Request(url))).status).toBe(404);
    expect((await put({ link, expiresAt: Date.now() + 60_000 })).status).toBe(204);
    const got = await relay.fetch(new Request(url));
    expect(got.status).toBe(200);
    await expect(got.json()).resolves.toEqual({ link });
    expect((await put({ link: `${link}x`, expiresAt: Date.now() + 60_000 })).status).toBe(409);
    expect((await put({ link, expiresAt: Date.now() + 3_600_000 })).status).toBe(400);
    expect((await put({ link: "https://evil.test", expiresAt: Date.now() + 1 })).status).toBe(400);
  });

  it("routes /device-pair/<CODE> to a code-scoped DO and rejects malformed codes", async () => {
    const fetch = vi.fn(async () => new Response("ok"));
    const idFromName = vi.fn(() => ({}));
    const env = { RELAY: { idFromName, get: vi.fn(() => ({ fetch })) } } as unknown as RelayEnvArg;
    await relayWorker.fetch(new Request("https://relay.test/device-pair/ABCD2345"), env);
    expect(idFromName).toHaveBeenCalledWith("device-pair:ABCD2345");
    const bad = await relayWorker.fetch(new Request("https://relay.test/device-pair/abcd"), env);
    expect(bad.status).toBe(404);
  });

  it("validates device connection ids at the Worker before waking a DO", async () => {
    const get = vi.fn();
    const env = { RELAY: { idFromName: vi.fn(), get } } as unknown as RelayEnvArg;
    const res = await relayWorker.fetch(
      new Request("https://relay.test/ws?role=device&serverId=s&connectionId=nope&v=2"),
      env,
    );
    expect(res.status).toBe(400);
    expect(get).not.toHaveBeenCalled();
  });

  it("gives device sockets their own per-IP connect budget", async () => {
    const fetch = vi.fn(async () => new Response("ok"));
    const env = {
      RELAY: { idFromName: vi.fn(() => ({})), get: vi.fn(() => ({ fetch })) },
    } as unknown as RelayEnvArg;
    const knock = (query: string) =>
      relayWorker.fetch(
        new Request(`https://relay.test/ws?serverId=s&v=2&${query}`, {
          headers: { "CF-Connecting-IP": "203.0.113.45" },
        }),
        env,
      );
    for (let i = 0; i < MAX_RELAY_CONNECTS_PER_IP_PER_MINUTE; i++) await knock("role=client");
    expect((await knock("role=client")).status).toBe(429);
    // Devices and the daemon's data sockets for them are still admitted from the same IP.
    for (let i = 0; i < MAX_RELAY_DEVICE_CONNECTS_PER_IP_PER_MINUTE / 2; i++) {
      expect((await knock(`role=device&connectionId=${DEVICE_ID}`)).status).not.toBe(429);
      expect((await knock(`role=server&connectionId=${DEVICE_ID}`)).status).not.toBe(429);
    }
    expect((await knock(`role=device&connectionId=${DEVICE_ID}`)).status).toBe(429);
  });
});
