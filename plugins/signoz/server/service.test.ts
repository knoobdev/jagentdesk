import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import pino from "pino";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FileSecretStore } from "../../../packages/server/src/server/plugins/builtin/host-api.js";
import { createSignozAgentTools, SIGNOZ_WRITE_TOOL_NAMES } from "./agent-tools.js";
import { SignozService } from "./service.js";
import { FAKE_TRACE_ID, type FakeSignoz, startFakeSignoz } from "./test-support/fake-signoz.js";

const logger = pino({ level: "silent" });

describe("SignozService", () => {
  let dir: string;
  let fake: FakeSignoz;
  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), "signoz-service-"));
  });
  afterEach(async () => {
    await fake?.close();
    rmSync(dir, { recursive: true, force: true });
  });

  function service() {
    return new SignozService({ builtinDir: dir, secrets: new FileSecretStore(dir), logger });
  }

  it("checks an API key connection and keeps the key out of connections.json", async () => {
    fake = await startFakeSignoz({ apiKeys: { "sk-readonly-123": "signoz-viewer" } });
    const signoz = service();
    await signoz.initialize();
    const saved = await signoz.save({
      id: "",
      name: "Company",
      url: `${fake.url}/`,
      authMethod: "api_key",
      apiKey: "sk-readonly-123",
    });
    expect(saved).toMatchObject({
      status: "connected",
      role: "viewer",
      canWrite: false,
      isDefault: true,
      identity: "ci-readonly",
      version: "v0.152.0",
    });
    const onDisk = readFileSync(path.join(dir, "signoz", "connections.json"), "utf8");
    expect(onDisk).not.toContain("sk-readonly-123");
    expect(readFileSync(path.join(dir, "secrets.json"), "utf8")).not.toContain("sk-readonly-123");
  });

  it("marks a wrong API key unauthorized", async () => {
    fake = await startFakeSignoz({ apiKeys: { good: "signoz-viewer" } });
    const signoz = service();
    await signoz.initialize();
    const saved = await signoz.save({
      id: "",
      name: "Bad",
      url: fake.url,
      authMethod: "api_key",
      apiKey: "bad",
    });
    expect(saved.status).toBe("unauthorized");
    expect(saved.lastError).not.toContain('bad"');
  });

  it("stores a browser sign-in, survives a restart with an aged token, then needs sign-in after revocation", async () => {
    fake = await startFakeSignoz({ userRole: "signoz-viewer" });
    const first = service();
    await first.initialize();
    const created = await first.save({
      id: "",
      name: "Local",
      url: fake.url,
      authMethod: "browser",
    });
    expect(created.status).toBe("sign_in_again");
    const connected = await first.completeBrowserSignIn(created.id, {
      ...fake.issueSession(),
      expiresIn: null,
    });
    expect(connected).toMatchObject({
      status: "connected",
      role: "viewer",
      identity: "viewer@fake.test",
    });

    // Daemon off longer than the rotation interval.
    fake.expireAccessTokens();
    const second = service();
    await second.initialize();
    const checked = await second.check(created.id);
    expect(checked.status).toBe("connected");
    expect(fake.rotations()).toBeGreaterThanOrEqual(1);

    fake.revokeAll();
    fake.expireAccessTokens();
    const after = await second.check(created.id);
    expect(after.status).toBe("sign_in_again");
  });

  it("rejects a sign-in pair that cannot read the user", async () => {
    fake = await startFakeSignoz();
    const signoz = service();
    await signoz.initialize();
    const created = await signoz.save({
      id: "",
      name: "Local",
      url: fake.url,
      authMethod: "browser",
    });
    await expect(
      signoz.completeBrowserSignIn(created.id, {
        accessToken: "forged",
        refreshToken: "forged",
        expiresIn: null,
      }),
    ).rejects.toMatchObject({ code: "sign_in_again" });
    expect(signoz.connection(created.id)?.status).toBe("sign_in_again");
  });

  it("resolves connections by name and gives a viewer no write tools", async () => {
    fake = await startFakeSignoz({ apiKeys: { key: "signoz-viewer" } });
    const signoz = service();
    await signoz.initialize();
    await signoz.save({
      id: "",
      name: "Prod",
      url: fake.url,
      authMethod: "api_key",
      apiKey: "key",
    });
    expect(signoz.resolve("prod").record.name).toBe("Prod");
    expect(() => signoz.resolve("missing")).toThrow(/No SigNoz connection named/);
    const tools = createSignozAgentTools({
      service: signoz,
      callerAgentId: "agent-1",
      requestPermission: async () => ({ behavior: "deny", message: "no" }),
      includeWrites: signoz.records().some((record) => record.role !== "viewer"),
    });
    const names = tools.map((tool) => tool.name);
    expect(names).toContain("signoz_get_trace");
    for (const write of SIGNOZ_WRITE_TOOL_NAMES) expect(names).not.toContain(write);

    const getTrace = tools.find((tool) => tool.name === "signoz_get_trace");
    const result = await getTrace?.handler({ traceId: FAKE_TRACE_ID }, {} as never);
    const parsed = JSON.parse(String(result?.content[0]?.text)) as {
      errorSpans: { spanId: string }[];
      spans: { spanId: string; depth: number }[];
      truncated: boolean;
    };
    expect(parsed.errorSpans.map((span) => span.spanId)).toEqual(["b1", "c1"]);
    expect(parsed.spans.map((span) => [span.spanId, span.depth])).toEqual([
      ["a1", 0],
      ["b1", 1],
      ["c2", 2],
      ["c1", 2],
    ]);
    expect(parsed.truncated).toBe(false);
  });

  it("asks before a write and does nothing when denied", async () => {
    fake = await startFakeSignoz({ apiKeys: { key: "signoz-editor" } });
    const signoz = service();
    await signoz.initialize();
    await signoz.save({
      id: "",
      name: "Prod",
      url: fake.url,
      authMethod: "api_key",
      apiKey: "key",
    });
    const asked: string[] = [];
    const tools = createSignozAgentTools({
      service: signoz,
      callerAgentId: "agent-1",
      requestPermission: async (_agent, request) => {
        asked.push(request.title);
        return { behavior: "deny", message: "no" };
      },
      includeWrites: true,
    });
    const create = tools.find((tool) => tool.name === "signoz_set_alert_disabled");
    const before = fake.calls.length;
    const result = await create?.handler({ id: "rule-1", disabled: true }, {} as never);
    expect(result?.isError).toBe(true);
    expect(asked).toEqual(["Disable SigNoz alert rule rule-1"]);
    expect(fake.calls.slice(before).some((call) => call.path.startsWith("/api/v2/rules"))).toBe(
      false,
    );
  });
});
