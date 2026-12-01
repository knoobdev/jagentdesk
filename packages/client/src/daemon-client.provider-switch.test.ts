import { afterEach, describe, expect, test } from "vitest";
import { DaemonClient, type DaemonTransport } from "./daemon-client";

// Guard for mid-session provider switching (spec 40 §3, ADR-0057). Picking another provider's
// model for a live agent must reach the daemon as `switch_agent_provider_request`, never as a
// plain model change. This went missing once already (an upstream picker port); keep it on the wire.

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
              serverId: "srv_provider_switch",
              hostname: null,
              version: null,
              features: { crossProviderContinuity: true },
            },
          },
        }),
      );
    },
    reply: (message: unknown) => onMessage(JSON.stringify({ type: "session", message })),
  };
}

function lastRequest(sent: string[]): Record<string, unknown> {
  const frame = JSON.parse(sent.at(-1) ?? "null") as { type: string; message: unknown };
  expect(frame.type).toBe("session");
  return frame.message as Record<string, unknown>;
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
    clientId: "clsk_provider_switch",
    reconnect: { enabled: false },
    transportFactory: () => mock.transport,
  });
  clients.push(client);
  const connecting = client.connect();
  mock.open();
  await connecting;
  return { client, mock };
}

describe("provider switch on the wire", () => {
  test("switchAgentProvider sends switch_agent_provider_request for the same agent", async () => {
    const { client, mock } = await connect();

    const switching = client.switchAgentProvider("agent-1", "codex", "gpt-5.5");
    const request = lastRequest(mock.sent);
    expect(request).toMatchObject({
      type: "switch_agent_provider_request",
      agentId: "agent-1",
      provider: "codex",
      modelId: "gpt-5.5",
    });
    mock.reply({
      type: "switch_agent_provider_response",
      payload: { requestId: request.requestId, agentId: "agent-1", accepted: true, error: null },
    });
    await switching;
  });

  test("setAgentModel stays a plain model change", async () => {
    const { client, mock } = await connect();

    const changing = client.setAgentModel("agent-1", "opus");
    const request = lastRequest(mock.sent);
    expect(request).toMatchObject({
      type: "set_agent_model_request",
      agentId: "agent-1",
      modelId: "opus",
    });
    mock.reply({
      type: "set_agent_model_response",
      payload: { requestId: request.requestId, agentId: "agent-1", accepted: true, error: null },
    });
    await changing;
  });
});
