import { once } from "node:events";
import { expect, test } from "vitest";
import { WebSocket } from "ws";
import { createTestJAgentDeskDaemon } from "./test-utils/index.js";
import { withTimeout } from "../utils/promise-timeout.js";

// Paseo's daemon-shutdown.e2e forks a real daemon worker. JAgentDesk runs the same scenarios on the
// in-process test daemon (fake agent clients), whose close() runs the WebSocket server shutdown.
// A paused peer never reads the close frame, so without a bound the close waits for ws's 30 s
// close timeout.
const SHUTDOWN_TIMEOUT_MS = 10_000;

async function withPeer(run: (socket: WebSocket, close: () => Promise<void>) => Promise<void>) {
  const daemon = await createTestJAgentDeskDaemon();
  const socket = new WebSocket(`ws://127.0.0.1:${daemon.port}/ws`, { handshakeTimeout: 5_000 });
  let closed = false;
  const close = async () => {
    closed = true;
    await withTimeout(daemon.close(), SHUTDOWN_TIMEOUT_MS, "Daemon did not shut down");
  };
  try {
    await once(socket, "open");
    await run(socket, close);
  } finally {
    socket.terminate();
    if (!closed) await daemon.close();
  }
}

async function startSession(socket: WebSocket) {
  const status = once(socket, "message");
  socket.send(
    JSON.stringify({
      type: "hello",
      clientId: "shutdown-peer",
      clientType: "browser",
      protocolVersion: 1,
    }),
  );
  const [data] = await withTimeout(status, 5_000, "Daemon did not send server info");
  expect(JSON.parse(String(data))).toMatchObject({
    type: "session",
    message: { type: "status", payload: { status: "server_info" } },
  });
}

test("the daemon shuts down and closes a responsive peer", async () => {
  await withPeer(async (socket, close) => {
    await startSession(socket);
    const peerClosed = once(socket, "close");
    await close();
    const [code] = await withTimeout(peerClosed, 5_000, "Peer did not close");
    expect(code).toBe(1005);
  });
}, 60_000);

test("the daemon shuts down with a silent session", async () => {
  await withPeer(async (socket, close) => {
    await startSession(socket);
    socket.pause();
    await close();
  });
}, 60_000);

test("the daemon shuts down with a silent peer awaiting hello", async () => {
  await withPeer(async (socket, close) => {
    socket.pause();
    await close();
  });
}, 60_000);
