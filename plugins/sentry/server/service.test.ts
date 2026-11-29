import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import pino from "pino";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FileSecretStore } from "../../../packages/server/src/server/plugins/builtin/host-api.js";
import {
  createSentryAgentTools,
  SENTRY_READ_TOOL_NAMES,
  SENTRY_WRITE_TOOL_NAMES,
  type SentryToolPermissionRequest,
} from "./agent-tools.js";
import { type BrowserFlowFinished, SentryService } from "./service.js";
import { type FakeSentry, startFakeSentry } from "./test-support/fake-sentry.js";

const logger = pino({ level: "silent" });
const READ = ["org:read", "project:read", "team:read", "member:read", "event:read"];

function allFiles(dir: string): string {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => readFileSync(path.join(entry.parentPath, entry.name), "utf8"))
    .join("\n");
}

describe("SentryService", () => {
  let dir: string;
  let fake: FakeSentry;
  beforeEach(async () => {
    dir = mkdtempSync(path.join(os.tmpdir(), "sentry-service-"));
    fake = await startFakeSentry();
  });
  afterEach(async () => {
    await fake.close();
    rmSync(dir, { recursive: true, force: true });
  });

  function service() {
    return new SentryService({
      builtinDir: dir,
      secrets: new FileSecretStore(dir),
      logger,
      minPollIntervalMs: 10,
    });
  }

  it("checks a read-only auth token: organization, scopes, Read only; token stays encrypted", async () => {
    fake.state.tokens.set("sntryu_readonly_token_value", { scopes: READ });
    const sentry = service();
    await sentry.initialize();
    const saved = await sentry.save({
      id: "",
      name: "Local",
      url: `${fake.url}/organizations/jad-test/issues/`,
      authMethod: "token",
      token: "sntryu_readonly_token_value",
    });
    expect(saved).toMatchObject({
      status: "connected",
      url: fake.url,
      access: "read_only",
      canTriage: false,
      orgRole: "member",
      organization: { slug: "jad-test", name: "JAD Test" },
      identity: "member@jad.test",
    });
    expect(saved.scopes).toEqual([...READ].sort());
    expect(JSON.stringify(sentry.list())).not.toContain("sntryu_readonly_token_value");
    expect(allFiles(dir)).not.toContain("sntryu_readonly_token_value");
  });

  it("marks a token with event:write and a member role as Can triage", async () => {
    fake.state.tokens.set("triage", { scopes: [...READ, "event:write"] });
    const sentry = service();
    const saved = await sentry.save({
      id: "",
      name: "T",
      url: fake.url,
      authMethod: "token",
      token: "triage",
    });
    expect(saved).toMatchObject({ access: "can_triage", canTriage: true });
    // The role decides: a role without event:write keeps it Read only.
    fake.state.roleScopes = READ;
    expect(await sentry.check(saved.id)).toMatchObject({ access: "read_only" });
  });

  it("reports a wrong token as Unauthorized", async () => {
    const sentry = service();
    const saved = await sentry.save({
      id: "",
      name: "Bad",
      url: fake.url,
      authMethod: "token",
      token: "nope",
    });
    expect(saved.status).toBe("unauthorized");
    expect(saved.lastError).toMatch(/Unauthorized/u);
  });

  it("signs in with the device grant, survives a restart, refreshes, and asks to sign in again", async () => {
    const sentry = service();
    await sentry.saveOAuthApp(fake.url, "client-123", "");
    const connection = await sentry.save({
      id: "",
      name: "Browser",
      url: fake.url,
      authMethod: "browser",
    });
    expect(connection.status).toBe("sign_in_again");
    const finished = new Promise<BrowserFlowFinished>((resolve) => sentry.onFlowFinished(resolve));
    const started = await sentry.startBrowserSignIn(connection.id);
    expect(started).toMatchObject({ mode: "device", userCode: "ABCD-EFGH" });
    expect(started.openUrl).toBe(`${fake.url}/oauth/device/?user_code=ABCD-EFGH`);
    const [device] = [...fake.state.devices.values()];
    expect(device).toMatchObject({ clientId: "client-123" });
    device.status = "approved";
    const result = await finished;
    expect(result).toMatchObject({ ok: true, connectionId: connection.id });
    expect(result.connection).toMatchObject({ status: "connected", access: "can_triage" });

    const restarted = service();
    await restarted.initialize();
    expect((await restarted.check(connection.id)).status).toBe("connected");

    // An expired access token is refreshed once, transparently.
    for (const token of fake.state.tokens.values()) token.expired = true;
    expect((await restarted.check(connection.id)).status).toBe("connected");
    expect(
      fake.state.requests.some((request) => request.body.includes("grant_type=refresh_token")),
    ).toBe(true);

    // Revoked on Sentry: refresh fails → Sign in again.
    fake.state.tokens.clear();
    expect((await restarted.check(connection.id)).status).toBe("sign_in_again");
  });

  it("reports a denied or cancelled sign-in", async () => {
    const sentry = service();
    await sentry.saveOAuthApp(fake.url, "client-123", undefined);
    const connection = await sentry.save({
      id: "",
      name: "B",
      url: fake.url,
      authMethod: "browser",
    });
    const first = new Promise<BrowserFlowFinished>((resolve) => sentry.onFlowFinished(resolve));
    await sentry.startBrowserSignIn(connection.id);
    [...fake.state.devices.values()][0].status = "denied";
    expect(await first).toMatchObject({ ok: false, errorCode: "denied" });
    const second = new Promise<BrowserFlowFinished>((resolve) => sentry.onFlowFinished(resolve));
    const started = await sentry.startBrowserSignIn(connection.id);
    sentry.cancelBrowserSignIn(started.flowId);
    expect(await second).toMatchObject({
      ok: false,
      errorCode: "cancelled",
      error: "Sign-in was cancelled",
    });
  });

  it("falls back to authorization code + PKCE on a loopback port without the device route", async () => {
    fake.state.deviceRoute = false;
    const sentry = service();
    await sentry.saveOAuthApp(fake.url, "client-123", "secret-xyz");
    const connection = await sentry.save({
      id: "",
      name: "L",
      url: fake.url,
      authMethod: "browser",
    });
    const finished = new Promise<BrowserFlowFinished>((resolve) => sentry.onFlowFinished(resolve));
    const started = await sentry.startBrowserSignIn(connection.id);
    expect(started.mode).toBe("loopback");
    const authorize = new URL(started.openUrl);
    expect(authorize.pathname).toBe("/oauth/authorize/");
    expect(authorize.searchParams.get("code_challenge_method")).toBe("S256");
    const redirect = new URL(authorize.searchParams.get("redirect_uri") ?? "");
    expect(redirect.hostname).toBe("127.0.0.1");
    expect(redirect.pathname).toBe("/sentry/callback");
    const wrongState = await fetch(`${redirect}?code=good-code&state=forged`);
    expect(wrongState.status).toBe(400);
    const page = await fetch(
      `${redirect}?code=good-code&state=${authorize.searchParams.get("state")}`,
    );
    expect(await page.text()).toContain("Connected to JAgentDesk. You can close this tab.");
    expect((await finished).connection).toMatchObject({ status: "connected" });
    const exchange = fake.state.requests.find((request) =>
      request.body.includes("authorization_code"),
    );
    expect(exchange?.body).toContain("code_verifier=");
    expect(exchange?.body).toContain("client_secret=secret-xyz");
    expect(allFiles(dir)).not.toContain("secret-xyz");
  });
});

describe("sentry_* agent tools", () => {
  let dir: string;
  let fake: FakeSentry;
  beforeEach(async () => {
    dir = mkdtempSync(path.join(os.tmpdir(), "sentry-tools-"));
    fake = await startFakeSentry();
  });
  afterEach(async () => {
    await fake.close();
    rmSync(dir, { recursive: true, force: true });
  });

  async function setup(scopes: string[]) {
    fake.state.tokens.set("tok", { scopes });
    const sentry = new SentryService({
      builtinDir: dir,
      secrets: new FileSecretStore(dir),
      logger,
    });
    await sentry.save({ id: "", name: "Local", url: fake.url, authMethod: "token", token: "tok" });
    return sentry;
  }

  function call(tools: ReturnType<typeof createSentryAgentTools>, name: string, input: unknown) {
    const tool = tools.find((entry) => entry.name === name);
    if (!tool) throw new Error(`missing ${name}`);
    return tool.handler(input) as Promise<{ content: { text: string }[]; isError?: boolean }>;
  }

  it("read only: finds the issue, names the exception and in-app frame, masks PII, no write tools", async () => {
    const sentry = await setup(READ);
    const tools = createSentryAgentTools({
      service: sentry,
      callerAgentId: "agent-1",
      requestPermission: async () => ({ behavior: "deny", message: "no" }),
      includeWrites: false,
    });
    expect(tools.map((tool) => tool.name)).toEqual([...SENTRY_READ_TOOL_NAMES]);
    const searchText = (await call(tools, "sentry_search_issues", { projects: ["2"] })).content[0]
      .text;
    expect(searchText).toMatch(/^\{/u);
    const search = JSON.parse(searchText);
    expect(search.issues[0]).toMatchObject({ shortId: "WEB-JS-4", level: "error", events: 3 });
    const result = await call(tools, "sentry_get_issue", { issue: "WEB-JS-4" });
    const text = result.content[0].text;
    const body = JSON.parse(text);
    const exception = body.latestEvent.exceptions[0];
    expect(exception.type).toBe("TypeError");
    expect(exception.frames).toHaveLength(30);
    expect(exception.framesOmitted).toBe(11);
    const crash = exception.frames.at(-1);
    expect(crash).toMatchObject({
      function: "computeCartTotal",
      file: "src/cart.js",
      line: 3,
      inApp: true,
    });
    expect(crash.context.join("\n")).toContain("item.price.amount");
    expect(crash.vars.password).toBe("[masked]");
    expect(text).not.toContain("cust1@shop.jad.test");
    expect(text).not.toContain("192.0.2.44");
    expect(text).not.toContain("4111111111111111");
    expect(text).not.toContain("10.0.0.5");
  });

  it("can triage: resolve goes through the permission card; a denied card changes nothing", async () => {
    const sentry = await setup([...READ, "event:write"]);
    const asked: SentryToolPermissionRequest[] = [];
    let allow = false;
    const tools = createSentryAgentTools({
      service: sentry,
      callerAgentId: "agent-1",
      requestPermission: async (_agent, request) => {
        asked.push(request);
        return allow ? { behavior: "allow" } : { behavior: "deny", message: "Denied" };
      },
      includeWrites: true,
    });
    expect(tools.map((tool) => tool.name)).toEqual([
      ...SENTRY_READ_TOOL_NAMES,
      ...SENTRY_WRITE_TOOL_NAMES,
    ]);
    const denied = await call(tools, "sentry_update_issue", {
      issues: ["WEB-JS-4"],
      action: "resolve",
    });
    expect(denied.isError).toBe(true);
    expect(fake.state.issueStatus.get("11")).toBe("unresolved");
    allow = true;
    const allowed = await call(tools, "sentry_update_issue", {
      issues: ["WEB-JS-4"],
      action: "resolve",
    });
    expect(allowed.isError).toBeUndefined();
    expect(fake.state.issueStatus.get("11")).toBe("resolved");
    expect(asked[0]).toMatchObject({
      name: "sentry_update_issue",
      title: "Resolve Sentry issue WEB-JS-4",
    });
  });

  it("a Read only connection refuses writes even when the write tools exist", async () => {
    const sentry = await setup(READ);
    const tools = createSentryAgentTools({
      service: sentry,
      callerAgentId: "agent-1",
      requestPermission: async () => ({ behavior: "allow" }),
      includeWrites: true,
    });
    const result = await call(tools, "sentry_update_issue", { issues: ["11"], action: "resolve" });
    expect(result.content[0].text).toMatch(/^read_only:/u);
    expect(fake.state.issueStatus.get("11")).toBe("unresolved");
  });
});
