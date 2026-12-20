import { describe, expect, test } from "vitest";

import { AgentMcpTokenRegistry } from "./agent/mcp-token-registry.js";
import {
  createRequireBearerMiddleware,
  extractHttpBearerToken,
  extractWsBearerProtocol,
  extractWsBearerToken,
  hashDaemonPassword,
  resolveAgentMcpCaller,
  isBearerTokenValidAsync,
  isBearerTokenValid,
  shouldBypassBearerAuth,
} from "./auth.js";

const CORRECT_PASSWORD_HASH = "$2b$12$OLxyuuP9uLK30Uzc4wQX0O6liuU/Q1t5P2b0Ebf36mULvpVK3DRZW";

describe("daemon bearer validator", () => {
  test("allows any token when no password is configured", () => {
    expect(isBearerTokenValid({ password: undefined, token: null })).toBe(true);
    expect(isBearerTokenValid({ password: undefined, token: "anything" })).toBe(true);
  });

  test("accepts the plaintext token against the bcrypt hash and rejects missing or wrong tokens", async () => {
    expect(
      await isBearerTokenValidAsync({ password: CORRECT_PASSWORD_HASH, token: "correct-password" }),
    ).toBe(true);
    expect(isBearerTokenValid({ password: CORRECT_PASSWORD_HASH, token: "correct-password" })).toBe(
      true,
    );
    expect(await isBearerTokenValidAsync({ password: CORRECT_PASSWORD_HASH, token: null })).toBe(
      false,
    );
    expect(await isBearerTokenValidAsync({ password: CORRECT_PASSWORD_HASH, token: "wrong" })).toBe(
      false,
    );
  });

  test("hashes a password into a bcrypt value", () => {
    const hash = hashDaemonPassword("correct-password");

    expect(hash).toMatch(/^\$2[aby]\$12\$/);
    expect(isBearerTokenValid({ password: hash, token: "correct-password" })).toBe(true);
  });

  test("extracts HTTP bearer tokens", () => {
    expect(extractHttpBearerToken("Bearer secret")).toBe("secret");
    expect(extractHttpBearerToken("Basic secret")).toBeNull();
    expect(extractHttpBearerToken(undefined)).toBeNull();
  });

  test("extracts WebSocket JAgentDesk bearer subprotocol tokens", () => {
    const protocol = extractWsBearerProtocol("chat, jagentdesk.bearer.secret.with.dots");

    expect(protocol).toBe("jagentdesk.bearer.secret.with.dots");
    expect(extractWsBearerToken(protocol)).toBe("secret.with.dots");
    expect(extractWsBearerToken("jagentdesk.other.secret")).toBeNull();
  });

  test("bypasses bearer auth for preflight, liveness, and capability-token routes", () => {
    // Preflight is always bypassed regardless of path.
    expect(shouldBypassBearerAuth("OPTIONS", "/api/status")).toBe(true);
    // Unauthenticated liveness probe.
    expect(shouldBypassBearerAuth("GET", "/api/health")).toBe(true);
    // Guarded by its own single-use download token, not the daemon password.
    expect(shouldBypassBearerAuth("GET", "/api/files/download")).toBe(true);
    // Guarded by its own per-agent capability tokens (see
    // resolveAgentMcpCaller), not the daemon password.
    expect(shouldBypassBearerAuth("POST", "/mcp/agents")).toBe(true);
    // Everything else stays behind the daemon password.
    expect(shouldBypassBearerAuth("GET", "/api/status")).toBe(false);
    expect(shouldBypassBearerAuth("POST", "/api/files/upload")).toBe(false);
  });

  test("returns 429 from HTTP bearer middleware when password verification is throttled", async () => {
    const middleware = createRequireBearerMiddleware({
      getPasswordHash: () => CORRECT_PASSWORD_HASH,
      verifyPassword: async () => ({ ok: false, throttled: true }),
    });
    const req = {
      method: "GET",
      path: "/api/status",
      header: (name: string) =>
        name.toLowerCase() === "authorization" ? "Bearer guess" : undefined,
    } as Parameters<typeof middleware>[0];
    let statusCode: number | undefined;
    let body: unknown;
    const settled = new Promise<void>((resolve) => {
      const res = {
        status(code: number) {
          statusCode = code;
          return this;
        },
        json(payload: unknown) {
          body = payload;
          resolve();
          return this;
        },
      } as unknown as Parameters<typeof middleware>[1];
      middleware(req, res, () => resolve());
    });
    await settled;
    expect(statusCode).toBe(429);
    expect(body).toEqual({ error: "Too many authentication attempts" });
  });
});

describe("agent MCP caller resolution", () => {
  test("binds a per-agent capability token to its agentId", async () => {
    const registry = new AgentMcpTokenRegistry();
    const token = registry.issue("agent-1");
    expect(
      await resolveAgentMcpCaller({
        authorizationHeader: `Bearer ${token}`,
        queryCallerAgentId: "agent-1",
        resolveAgentToken: (t) => registry.resolve(t),
        passwordHash: CORRECT_PASSWORD_HASH,
      }),
    ).toEqual({ kind: "agent", agentId: "agent-1" });
  });

  test("rejects a per-agent token whose callerAgentId does not match", async () => {
    const registry = new AgentMcpTokenRegistry();
    const token = registry.issue("agent-1");
    expect(
      await resolveAgentMcpCaller({
        authorizationHeader: `Bearer ${token}`,
        queryCallerAgentId: "agent-2",
        resolveAgentToken: (t) => registry.resolve(t),
        passwordHash: CORRECT_PASSWORD_HASH,
      }),
    ).toEqual({ kind: "forbidden", reason: "callerAgentId does not match token" });
  });

  test("still accepts a valid daemon-password bearer as an owner caller", async () => {
    expect(
      await resolveAgentMcpCaller({
        authorizationHeader: "Bearer correct-password",
        queryCallerAgentId: "agent-2",
        resolveAgentToken: () => null,
        passwordHash: CORRECT_PASSWORD_HASH,
      }),
    ).toEqual({ kind: "owner", callerAgentId: "agent-2" });
  });

  test("fails closed without a token or a valid password", async () => {
    expect(
      await resolveAgentMcpCaller({
        authorizationHeader: undefined,
        queryCallerAgentId: undefined,
        resolveAgentToken: () => null,
        passwordHash: CORRECT_PASSWORD_HASH,
      }),
    ).toEqual({ kind: "unauthorized" });
    expect(
      await resolveAgentMcpCaller({
        authorizationHeader: "Bearer wrong-token",
        queryCallerAgentId: undefined,
        resolveAgentToken: () => null,
        passwordHash: CORRECT_PASSWORD_HASH,
      }),
    ).toEqual({ kind: "unauthorized" });
    // No password configured: still unauthorized — dropping credentials must
    // not become an unrestricted owner caller.
    expect(
      await resolveAgentMcpCaller({
        authorizationHeader: "Bearer whatever",
        queryCallerAgentId: undefined,
        resolveAgentToken: () => null,
        passwordHash: undefined,
      }),
    ).toEqual({ kind: "unauthorized" });
  });

  test("reports throttled password verification", async () => {
    expect(
      await resolveAgentMcpCaller({
        authorizationHeader: "Bearer guess",
        queryCallerAgentId: undefined,
        resolveAgentToken: () => null,
        passwordHash: CORRECT_PASSWORD_HASH,
        verifyPassword: async () => ({ ok: false, throttled: true }),
      }),
    ).toEqual({ kind: "throttled" });
  });
});
