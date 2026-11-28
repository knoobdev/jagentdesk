import { afterEach, describe, expect, it } from "vitest";
import { browserSecret, readIdentity, roleFromNames, SignozApi } from "./api.js";
import { SignozError } from "./errors.js";
import type { ConnectionSecret } from "./store.js";
import { type FakeSignoz, startFakeSignoz } from "./test-support/fake-signoz.js";

function harness(
  fake: FakeSignoz,
  initial: ConnectionSecret | null,
  method: "browser" | "api_key" = "browser",
) {
  let secret = initial;
  const lost: string[] = [];
  const api = new SignozApi(fake.url, method, fetch, {
    readSecret: async () => secret,
    writeSecret: async (next) => {
      secret = next;
    },
    authLost: (code) => lost.push(code),
    reachability: () => undefined,
  });
  return { api, lost, secret: () => secret };
}

describe("SignozApi sessions", () => {
  let fake: FakeSignoz;
  afterEach(async () => {
    await fake?.close();
  });

  it("rotates an access token SigNoz rejects and retries once", async () => {
    fake = await startFakeSignoz();
    const pair = fake.issueSession();
    const h = harness(fake, browserSecret(pair));
    fake.expireAccessTokens();
    const identity = await readIdentity(h.api);
    expect(identity).toEqual({ identity: "viewer@fake.test", role: "viewer" });
    expect(fake.rotations()).toBe(1);
    const stored = h.secret();
    expect(stored?.kind === "browser" && stored.accessToken).not.toBe(pair.accessToken);
  });

  it("rotates before the call when the stored rotation time passed", async () => {
    fake = await startFakeSignoz();
    const pair = fake.issueSession();
    const h = harness(fake, { ...browserSecret(pair), rotateAt_ms: Date.now() - 1 });
    await readIdentity(h.api);
    expect(fake.rotations()).toBe(1);
    expect(fake.calls.filter((call) => call.path === "/api/v2/users/me")).toHaveLength(1);
  });

  it("rotates once for concurrent calls", async () => {
    fake = await startFakeSignoz();
    const h = harness(fake, { ...browserSecret(fake.issueSession()), rotateAt_ms: 0 });
    await Promise.all([readIdentity(h.api), readIdentity(h.api), readIdentity(h.api)]);
    expect(fake.rotations()).toBe(1);
  });

  it("reports sign_in_again when the session cannot be refreshed", async () => {
    fake = await startFakeSignoz();
    const h = harness(fake, browserSecret(fake.issueSession()));
    fake.revokeAll();
    await expect(readIdentity(h.api)).rejects.toMatchObject({ code: "sign_in_again" });
    expect(h.lost).toContain("sign_in_again");
  });

  it("reports sign_in_again without a stored session", async () => {
    fake = await startFakeSignoz();
    const h = harness(fake, null);
    await expect(h.api.call({ method: "GET", path: "/api/v1/alerts" }, "x")).rejects.toBeInstanceOf(
      SignozError,
    );
    expect(h.lost).toEqual(["sign_in_again"]);
  });
});

describe("SignozApi API keys", () => {
  let fake: FakeSignoz;
  afterEach(async () => {
    await fake?.close();
  });

  it("reads the service account's role", async () => {
    fake = await startFakeSignoz({ apiKeys: { good: "signoz-viewer" } });
    const h = harness(fake, { kind: "api_key", apiKey: "good" }, "api_key");
    expect(await readIdentity(h.api)).toEqual({ identity: "ci-readonly", role: "viewer" });
  });

  it("maps a rejected key to unauthorized without echoing it", async () => {
    fake = await startFakeSignoz({ apiKeys: { good: "signoz-viewer" } });
    const h = harness(fake, { kind: "api_key", apiKey: "sk-wrong-secret" }, "api_key");
    const error = await readIdentity(h.api).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: "unauthorized" });
    expect(String((error as Error).message)).not.toContain("sk-wrong-secret");
    expect(h.lost).toContain("unauthorized");
  });
});

describe("roleFromNames", () => {
  it("picks the highest managed role and keeps custom roles read-only", () => {
    expect(roleFromNames(["signoz-viewer", "signoz-editor"])).toBe("editor");
    expect(roleFromNames(["signoz-admin"])).toBe("admin");
    expect(roleFromNames(["ADMIN"])).toBe("admin");
    expect(roleFromNames(["custom-oncall"])).toBe("viewer");
    expect(roleFromNames([])).toBe("viewer");
  });
});
