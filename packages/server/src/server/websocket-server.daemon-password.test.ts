import { readFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { WebSocket } from "ws";

import { isBearerTokenValidAsync } from "./auth.js";
import {
  createTestJAgentDeskDaemon,
  DaemonClient,
  type TestJAgentDeskDaemon,
} from "./test-utils/index.js";

// bcrypt hash of "shared-secret".
const SHARED_SECRET_HASH = "$2b$12$GMhF7pN4QnMlHOQXOqjd1OitKWPSmAO3FwB0PHzKtcZR/sAMryz76";
const originalEnv = { ...process.env };

function wsUrl(daemon: TestJAgentDeskDaemon): string {
  return `ws://127.0.0.1:${daemon.port}/ws`;
}

async function connectClient(
  daemon: TestJAgentDeskDaemon,
  password?: string,
): Promise<DaemonClient> {
  const client = new DaemonClient({
    url: wsUrl(daemon),
    ...(password ? { password } : {}),
    reconnect: { enabled: false },
  });
  await client.connect();
  return client;
}

/** Opens a raw socket and resolves with its close code and reason (no hello is sent). */
function rawSocketClose(
  daemon: TestJAgentDeskDaemon,
  password?: string,
): Promise<{ code: number; reason: string }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(
      wsUrl(daemon),
      password ? [`jagentdesk.bearer.${password}`] : undefined,
    );
    ws.once("close", (code, reason) => resolve({ code, reason: reason.toString() }));
    ws.once("error", reject);
    ws.once("open", () => {
      // An admitted socket stays open waiting for hello; close it ourselves.
      setTimeout(() => ws.close(1000, "admitted"), 200);
    });
  });
}

function waitForClose(client: DaemonClient): Promise<string | null> {
  return new Promise((resolve) => {
    const unsubscribe = client.subscribeConnectionStatus((state) => {
      if (state.status === "disconnected") {
        unsubscribe();
        resolve(state.reason ?? null);
      }
    });
  });
}

async function readPersistedPasswordHash(daemon: TestJAgentDeskDaemon): Promise<string | null> {
  const config = JSON.parse(
    await readFile(path.join(daemon.jagentdeskHome, "config.json"), "utf8"),
  ) as { daemon?: { auth?: { password?: string } } };
  return config.daemon?.auth?.password ?? null;
}

function rpcErrorCode(error: unknown): string | undefined {
  return typeof error === "object" && error !== null && "code" in error
    ? String((error as { code: unknown }).code)
    : undefined;
}

describe("live daemon password management (Paseo #11892)", () => {
  const cleanups: Array<() => Promise<void>> = [];

  beforeEach(() => {
    process.env = { ...originalEnv, JAGENTDESK_SUPERVISED: "0" };
    delete process.env.JAGENTDESK_PASSWORD;
  });

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!().catch(() => undefined);
    }
  });

  test("setting a password applies live, keeps the caller and evicts other Direct sessions", async () => {
    const daemon = await createTestJAgentDeskDaemon();
    cleanups.push(() => daemon.close());
    const caller = await connectClient(daemon);
    cleanups.push(() => caller.close());
    const other = await connectClient(daemon);
    cleanups.push(() => other.close());

    expect(caller.getLastServerInfoMessage()?.passwordConfigured).toBe(false);
    expect(caller.getLastServerInfoMessage()?.features?.daemonPasswordManagement).toBe(true);

    const otherClosed = waitForClose(other);
    const result = await caller.setDaemonPassword({ password: "first-password-1" });
    expect(result).toEqual({ passwordConfigured: true, disconnectedSessionCount: 1 });
    await expect(otherClosed).resolves.toBe("Password required");

    // The caller keeps working on its session.
    await expect(caller.fetchAgents()).resolves.toMatchObject({ entries: [] });

    // New Direct connections need the new password, over WebSocket and HTTP.
    await expect(rawSocketClose(daemon)).resolves.toEqual({
      code: 4401,
      reason: "Password required",
    });
    await expect(rawSocketClose(daemon, "wrong-password")).resolves.toEqual({
      code: 4401,
      reason: "Incorrect password",
    });
    const fresh = await connectClient(daemon, "first-password-1");
    cleanups.push(() => fresh.close());
    expect(fresh.getLastServerInfoMessage()?.passwordConfigured).toBe(true);
    const status = await fetch(`http://127.0.0.1:${daemon.port}/api/status`, {
      headers: { Authorization: "Bearer first-password-1" },
    });
    expect(status.status).toBe(200);
    expect(await status.json()).toMatchObject({ passwordConfigured: true });
    expect((await fetch(`http://127.0.0.1:${daemon.port}/api/status`)).status).toBe(401);

    // The hash is persisted for the next start.
    const hash = await readPersistedPasswordHash(daemon);
    expect(hash).not.toBeNull();
    await expect(
      isBearerTokenValidAsync({ password: hash ?? undefined, token: "first-password-1" }),
    ).resolves.toBe(true);
  });

  test("changing or removing a password proves the current one", async () => {
    const daemon = await createTestJAgentDeskDaemon({ auth: { password: SHARED_SECRET_HASH } });
    cleanups.push(() => daemon.close());
    const caller = await connectClient(daemon, "shared-secret");
    cleanups.push(() => caller.close());

    await expect(caller.setDaemonPassword({ password: "second-password-2" })).rejects.toSatisfy(
      (error: unknown) => rpcErrorCode(error) === "current_password_required",
    );
    await expect(
      caller.setDaemonPassword({ password: "second-password-2", currentPassword: "nope-nope" }),
    ).rejects.toSatisfy((error: unknown) => rpcErrorCode(error) === "incorrect_password");

    await expect(
      caller.setDaemonPassword({
        password: "second-password-2",
        currentPassword: "shared-secret",
      }),
    ).resolves.toEqual({ passwordConfigured: true, disconnectedSessionCount: 0 });
    await expect(rawSocketClose(daemon, "shared-secret")).resolves.toEqual({
      code: 4401,
      reason: "Incorrect password",
    });

    await expect(
      caller.setDaemonPassword({ password: null, currentPassword: "second-password-2" }),
    ).resolves.toEqual({ passwordConfigured: false, disconnectedSessionCount: 0 });
    expect(await readPersistedPasswordHash(daemon)).toBeNull();
    const open = await connectClient(daemon);
    cleanups.push(() => open.close());
    expect(open.getLastServerInfoMessage()?.passwordConfigured).toBe(false);
  });

  test("a password set by JAGENTDESK_PASSWORD cannot be changed over RPC", async () => {
    const daemon = await createTestJAgentDeskDaemon({
      auth: { password: SHARED_SECRET_HASH, managedByEnv: true },
    });
    cleanups.push(() => daemon.close());
    const caller = await connectClient(daemon, "shared-secret");
    cleanups.push(() => caller.close());
    expect(caller.getLastServerInfoMessage()?.passwordManagedByEnv).toBe(true);
    await expect(
      caller.setDaemonPassword({ password: "other-password", currentPassword: "shared-secret" }),
    ).rejects.toSatisfy((error: unknown) => rpcErrorCode(error) === "managed_by_env");
  });
});
