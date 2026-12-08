import { afterEach, describe, expect, test } from "vitest";
import { DaemonClient, type DaemonTransport } from "./daemon-client";

// Host stats pace (spec 47.1): a window on screen but not in use asks the daemon for a reading
// every 10 s on its open subscription; the shortest pace any listener wants wins.

function createTransport() {
  const sent: string[] = [];
  let onMessage: (data: unknown) => void = () => {};
  let onOpen: () => void = () => {};
  const transport: DaemonTransport = {
    send: (data) => {
      if (typeof data !== "string") return;
      const frame = JSON.parse(data) as { type?: string };
      if (frame.type === "ping") {
        onMessage(JSON.stringify({ type: "pong" }));
        return;
      }
      sent.push(data);
    },
    close: () => {},
    onMessage: (handler) => {
      onMessage = handler;
      return () => {};
    },
    onOpen: (handler) => {
      onOpen = handler;
      return () => {};
    },
    onClose: () => () => {},
    onError: () => () => {},
  };
  return {
    transport,
    sent,
    open: () => {
      onOpen();
      sent.length = 0;
      onMessage(
        JSON.stringify({
          type: "session",
          message: {
            type: "status",
            payload: {
              status: "server_info",
              serverId: "srv_host_stats",
              hostname: null,
              version: null,
              features: { hostStats: true },
            },
          },
        }),
      );
    },
    reply: (message: unknown) => onMessage(JSON.stringify({ type: "session", message })),
  };
}

const clients: DaemonClient[] = [];

afterEach(async () => {
  await Promise.all(clients.map((client) => client.close()));
  clients.length = 0;
});

async function connect() {
  const mock = createTransport();
  const client = new DaemonClient({
    url: "ws://test",
    clientId: "clsk_host_stats",
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);
  const connecting = client.connect();
  mock.open();
  await connecting;
  return { client, mock };
}

function hostStatsRequests(sent: string[]): Record<string, unknown>[] {
  return sent
    .map((data) => (JSON.parse(data) as { message: Record<string, unknown> }).message)
    .filter((message) => String(message.type).startsWith("host.stats."));
}

describe("host stats interval", () => {
  test("asks for the slowest pace only while every listener wants it", async () => {
    const { client, mock } = await connect();
    const slow = () => {};
    const fast = () => {};
    const stopSlow = client.subscribeHostStats(slow, { intervalMs: 10_000 });
    const [first] = hostStatsRequests(mock.sent);
    expect(first).toMatchObject({ type: "host.stats.subscribe.request", intervalMs: 10_000 });
    const subscriptionId = first?.subscriptionId;

    // A second listener on the default pace: same subscription, default interval.
    const stopFast = client.subscribeHostStats(fast);
    expect(hostStatsRequests(mock.sent).at(-1)).toEqual(
      expect.objectContaining({ type: "host.stats.subscribe.request", subscriptionId }),
    );
    expect(hostStatsRequests(mock.sent).at(-1)).not.toHaveProperty("intervalMs");

    // Back to slow once the fast listener leaves; nothing is sent when nothing changes.
    stopFast();
    expect(hostStatsRequests(mock.sent).at(-1)).toMatchObject({
      type: "host.stats.subscribe.request",
      subscriptionId,
      intervalMs: 10_000,
    });
    const count = hostStatsRequests(mock.sent).length;
    client.setHostStatsInterval(slow, 10_000);
    expect(hostStatsRequests(mock.sent)).toHaveLength(count);

    client.setHostStatsInterval(slow, null);
    expect(hostStatsRequests(mock.sent).at(-1)).toMatchObject({ subscriptionId });
    expect(hostStatsRequests(mock.sent).at(-1)).not.toHaveProperty("intervalMs");

    stopSlow();
    expect(hostStatsRequests(mock.sent).at(-1)).toMatchObject({
      type: "host.stats.unsubscribe.request",
      subscriptionId,
    });
  });
});
