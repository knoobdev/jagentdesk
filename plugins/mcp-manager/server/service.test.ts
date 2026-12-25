import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pino from "pino";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  FileSecretStore,
  PluginMcpServers,
  type PluginMcpServer,
} from "../../../packages/server/src/server/plugins/builtin/host-api.js";
import { installTitle, mcpManagerInstruction } from "./agent-tools.js";
import { agentToolName, toolNeedsApproval, uniqueServerId } from "./names.js";
import type { InstallPlan } from "./registry.js";
import { McpManagerService, normalizeServerUrl, packageOf } from "./service.js";
import { type FakeRegistry, startFakeRegistry } from "./test-support/fake-registry.js";
import { type OAuthMcpServer, startOAuthMcpServer } from "./test-support/oauth-mcp-server.js";

const logger = pino({ level: "silent" });
const STDIO_SERVER = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "test-support",
  "stdio-server.mjs",
);

function allFiles(dir: string): string {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => readFileSync(path.join(entry.parentPath, entry.name), "utf8"))
    .join("\n");
}

function textOf(result: { content?: unknown[] }): string {
  return (result.content ?? []).map((block) => (block as { text?: string }).text ?? "").join("\n");
}

describe("names", () => {
  it("builds mcp__<id>__<tool> names of at most 64 characters", () => {
    expect(agentToolName("mobbin", "search_screens")).toBe("mcp__mobbin__search_screens");
    const long = agentToolName("a_very_long_server_name1", `x${"y".repeat(80)}`);
    expect(long.length).toBeLessThanOrEqual(64);
    expect(long).not.toBe(agentToolName("a_very_long_server_name1", `x${"y".repeat(81)}`));
    expect(agentToolName("srv", "weird.name/with space")).toBe("mcp__srv__weird_name_with_space");
  });

  it("derives unique ids", () => {
    expect(uniqueServerId("Mobbin", new Set())).toBe("mobbin");
    expect(uniqueServerId("Mobbin", new Set(["mobbin"]))).toBe("mobbin_2");
    expect(uniqueServerId("123 Tools!", new Set())).toBe("m_123_tools");
  });

  it("asks for destructive or risky tools only (spec 46.5)", () => {
    expect(toolNeedsApproval("delete_note", { readOnlyHint: true })).toBe(false);
    expect(toolNeedsApproval("list", { destructiveHint: true })).toBe(true);
    expect(toolNeedsApproval("sendMessage", undefined)).toBe(true);
    expect(toolNeedsApproval("purchase-item", undefined)).toBe(true);
    expect(toolNeedsApproval("list_screens", undefined)).toBe(false);
    expect(toolNeedsApproval("delete_note", { idempotentHint: true })).toBe(true);
    expect(toolNeedsApproval("delete_note", { destructiveHint: false })).toBe(false);
  });
});

describe("install identity", () => {
  it("reads the pinned package of npx, uvx and docker launches", () => {
    const stdio = (command: string, args: string[]) =>
      packageOf({ transport: "stdio", command, args, env: {} });
    expect(stdio("npx", ["-y", "@acme/notes-mcp@2.3.1", "--flag"])).toEqual({
      kind: "npm",
      name: "@acme/notes-mcp",
      version: "2.3.1",
    });
    expect(stdio("uvx", ["notes-mcp==0.4.0"])).toEqual({
      kind: "pypi",
      name: "notes-mcp",
      version: "0.4.0",
    });
    expect(
      stdio("docker", ["run", "-i", "--rm", "-e", "KEY", "-v", "/a:/b", "acme/notes:1.2", "x"]),
    ).toEqual({ kind: "oci", name: "acme/notes", version: "1.2" });
    expect(stdio("node", ["server.mjs"])).toBeNull();
  });

  it("normalizes server URLs", () => {
    expect(normalizeServerUrl("https://MCP.Example.com:443/mcp/#x")).toBe(
      "https://mcp.example.com/mcp",
    );
    expect(normalizeServerUrl("https://mcp.example.com/")).toBe("https://mcp.example.com");
    expect(normalizeServerUrl("https://mcp.example.com/mcp?tenant=a")).not.toBe(
      normalizeServerUrl("https://mcp.example.com/mcp?tenant=b"),
    );
  });
});

describe("McpManagerService", () => {
  let home: string;
  let oauth: OAuthMcpServer;
  let plain: OAuthMcpServer;
  let registry: FakeRegistry;
  let services: McpManagerService[];

  beforeEach(async () => {
    home = realpathSync(mkdtempSync(path.join(os.tmpdir(), "mcp-manager-")));
    oauth = await startOAuthMcpServer({ tokenTtlSeconds: 3600 });
    plain = await startOAuthMcpServer({ requireAuth: false });
    registry = await startFakeRegistry([
      {
        name: "com.testdesign/mcp",
        title: "Test Design",
        description: "Design references for onboarding screens. Second sentence.",
        version: "1.4.0",
        websiteUrl: "https://testdesign.com",
        remotes: [{ type: "streamable-http", url: plain.mcpUrl }],
      },
    ]);
    services = [];
  });

  afterEach(async () => {
    for (const service of services) await service.stopAll();
    await oauth.close();
    await plain.close();
    await registry.close();
    rmSync(home, { recursive: true, force: true });
  });

  function create(overrides: Partial<ConstructorParameters<typeof McpManagerService>[0]> = {}) {
    const service = new McpManagerService({
      home,
      secretStore: new FileSecretStore(path.join(home, "builtin-plugins")),
      logger,
      hostName: () => "test-host",
      relayBaseUrl: () => null,
      endpoints: {
        registry: registry.url,
        npm: `${registry.url}/npm`,
        pypi: `${registry.url}/pypi`,
      },
      ...overrides,
    });
    services.push(service);
    return service;
  }

  it("leaves a built-in server out of agents' tools while its tool group is off (ADR-0087)", () => {
    const fake = (id: string, name: string): PluginMcpServer => ({
      id,
      name,
      pluginId: "test-builtin",
      description: name,
      command: `${id} mcp`,
      useWhen: `${name} work`,
      tools: () => [{ name: "inspect", description: null, inputSchema: { type: "object" } }],
      status: () => ({ status: "running", processes: 1, lastError: null }),
      callTool: async () => ({ content: [] }),
    });
    const pluginServers = new PluginMcpServers();
    pluginServers.register(fake("sketchpad", "Sketchpad"));
    pluginServers.register(fake("whiteboard", "Whiteboard"));
    const off = new Set(["whiteboard"]);
    const service = create({ pluginServers, pluginServerToolGroupEnabled: (id) => !off.has(id) });
    expect(service.list().map((server) => server.id)).toEqual(["sketchpad", "whiteboard"]);
    expect(service.agentPluginServers().map((server) => server.id)).toEqual(["sketchpad"]);
    const instruction = mcpManagerInstruction(service, "agent-1");
    expect(instruction).toContain("mcp__sketchpad__*");
    expect(instruction).not.toContain("mcp__whiteboard__*");
    const before = service.toolsVersion("agent-1");
    off.clear();
    expect(service.toolsVersion("agent-1")).not.toBe(before);
  });

  it("searches the registry and installs a remote candidate (A46.1)", async () => {
    const service = create();
    await service.initialize();
    const candidates = await service.candidates("testdesign");
    expect(candidates).toHaveLength(1);
    const card = candidates[0]!.card;
    expect(card).toMatchObject({
      id: "test_design",
      name: "Test Design",
      publisher: "testdesign.com",
      official: true,
      transport: "remote",
      url: plain.mcpUrl,
      command: null,
      host: "test-host",
      replaces: false,
    });
    const summary = await service.install(await service.resolve("com.testdesign/mcp"));
    expect(summary.status).toBe("ready");
    expect(summary.toolCount).toBe(3);
    expect(summary.useWhen).toContain("Design references for onboarding screens");
    const result = await service.callTool("test_design", "list_screens", { query: "onboarding" });
    expect(textOf(result)).toContain("screens for onboarding");
  });

  it("runs a stdio command pinned, in its own folder, with values from the secret store", async () => {
    const service = create();
    await service.initialize();
    const key = "sk-test-SECRET-123456";
    const plan = await service.resolve(`node ${STDIO_SERVER}`);
    expect(plan.official).toBe(false);
    const card = service.card(plan, service.idFor(plan));
    expect(card.command).toBe(`node ${STDIO_SERVER}`);
    plan.fields = [
      {
        name: "TEST_API_KEY",
        label: "TEST_API_KEY",
        description: null,
        kind: "env",
        required: true,
        secret: true,
        format: null,
      },
    ];
    plan.launch =
      plan.launch.transport === "stdio"
        ? {
            ...plan.launch,
            env: { TEST_EXPECTED_KEY_SHA256: createHash("sha256").update(key).digest("hex") },
          }
        : plan.launch;
    const installed = await service.install(plan, "notes");
    expect(installed.status).toBe("needs_sign_in");
    expect(installed.auth).toMatchObject({ kind: "api_key", connected: false });
    await expect(service.callTool("notes", "echo", { text: "x" })).rejects.toThrow(
      /needs sign-in — call mcp_connect/u,
    );

    const saved = await service.saveValues("notes", { TEST_API_KEY: key }, null);
    expect(saved.status).toBe("ready");
    expect(saved.auth.fields?.[0]).toMatchObject({ name: "TEST_API_KEY", set: true });
    expect(JSON.stringify(saved)).not.toContain(key);
    expect(textOf(await service.callTool("notes", "key_status", {}))).toBe("key ok");
    const where = JSON.parse(textOf(await service.callTool("notes", "cwd_home", {}))) as {
      cwd: string;
      home: string;
    };
    expect(where.cwd).toBe(path.join(home, "mcp", "notes"));
    expect(where.home).toBe(path.join(home, "mcp", "notes"));
    // The server prints the key to stderr; the log buffer must not.
    await new Promise((resolve) => setTimeout(resolve, 100));
    const logs = service
      .logs("notes")
      .map((line) => line.text)
      .join("\n");
    expect(logs).toContain("TEST_API_KEY=[redacted]");
    expect(logs).not.toContain(key);
    // Nothing on disk outside the encrypted vault holds it.
    expect(readFileSync(path.join(home, "mcp", "servers.json"), "utf8")).not.toContain(key);
    expect(allFiles(home)).not.toContain(key);
  });

  it("signs in through the loopback redirect (A46.3)", async () => {
    const service = create();
    await service.initialize();
    const finished: unknown[] = [];
    service.onConnectFinished((event) => finished.push(event));
    const installed = await service.install(await service.resolve(oauth.mcpUrl));
    expect(installed.official).toBe(false);
    expect(installed.status).toBe("needs_sign_in");
    expect(installed.auth.kind).toBe("oauth");
    const flow = await service.startConnect(installed.id, "loopback", null);
    expect(flow.redirectKind).toBe("loopback");
    const authorizeUrl = new URL(flow.authorizeUrl);
    expect(authorizeUrl.searchParams.get("code_challenge_method")).toBe("S256");
    expect(authorizeUrl.searchParams.get("redirect_uri")).toMatch(
      /^http:\/\/127\.0\.0\.1:\d+\/mcp\/callback$/u,
    );
    // The "browser": the provider's page redirects to the daemon's loopback listener.
    const provider = await fetch(authorizeUrl, { redirect: "manual" });
    const callback = await fetch(provider.headers.get("location")!);
    expect(await callback.text()).toContain("Connected to JAgentDesk");
    await flow.result;
    await expect.poll(() => finished.length).toBe(1);
    expect(finished[0]).toMatchObject({ id: installed.id, ok: true, toolCount: 3 });
    expect(service.summary(service.store.get(installed.id)!)).toMatchObject({
      status: "ready",
      auth: { kind: "oauth", connected: true },
    });
    expect(textOf(await service.callTool(installed.id, "get_flow", { id: "7" }))).toBe("flow 7");
    // Tokens live only in the encrypted vault.
    for (const token of [...oauth.issuedAccessTokens, ...oauth.issuedRefreshTokens])
      expect(allFiles(home)).not.toContain(token);
  });

  it("signs in through the deep link; the code_verifier never leaves the daemon (A46.4)", async () => {
    const service = create();
    await service.initialize();
    const installed = await service.install(await service.resolve(oauth.mcpUrl));
    const flow = await service.startConnect(installed.id, "deep_link", "agent-x");
    expect(flow.redirectKind).toBe("deep_link");
    expect(oauth.registeredRedirects).toContain("jagentdesk://mcp/oauth");
    const provider = await fetch(flow.authorizeUrl, { redirect: "manual" });
    const deepLink = new URL(provider.headers.get("location")!);
    expect(deepLink.protocol).toBe("jagentdesk:");
    // What a phone forwards over the paired connection.
    const forwarded = {
      state: deepLink.searchParams.get("state")!,
      code: deepLink.searchParams.get("code")!,
    };
    const summary = await service.completeConnect(forwarded);
    expect(summary.status).toBe("ready");
    expect(oauth.verifiersSeen).toHaveLength(1);
    const verifier = oauth.verifiersSeen[0]!;
    expect(verifier.length).toBeGreaterThanOrEqual(43);
    // Not in anything a client sees: the authorize URL, the deep link, the forwarded body, the reply.
    for (const visible of [
      flow.authorizeUrl,
      deepLink.toString(),
      JSON.stringify(forwarded),
      JSON.stringify(summary),
    ])
      expect(visible).not.toContain(verifier);
    // Only the token endpoint (daemon → provider) carried it.
    const carriers = oauth.requests.filter((request) =>
      `${new URLSearchParams(request.body).get("code_verifier")}|${decodeURIComponent(request.path)}|${request.body}`.includes(
        verifier,
      ),
    );
    expect(carriers.map((request) => request.path)).toEqual(["/token"]);
    await expect(service.completeConnect(forwarded)).rejects.toThrow(/expired or was not started/u);
  });

  it("reports a sign-in whose tokens cannot be saved as failed, not as a stray rejection", async () => {
    const unhandled: unknown[] = [];
    const record = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", record);
    try {
      const files = new FileSecretStore(path.join(home, "builtin-plugins"));
      const service = create({
        secretStore: {
          get: (id) => files.get(id),
          delete: (id) => files.delete(id),
          set: async (id, secret) => {
            if (id.includes("oauth.tokens")) throw new Error("keychain locked");
            await files.set(id, secret);
          },
        },
      });
      await service.initialize();
      const finishes: Array<{ ok: boolean; error: string | null }> = [];
      service.onConnectFinished((event) => finishes.push({ ok: event.ok, error: event.error }));
      const installed = await service.install(await service.resolve(oauth.mcpUrl));
      const flow = await service.startConnect(installed.id, "deep_link", null);
      const provider = await fetch(flow.authorizeUrl, { redirect: "manual" });
      const deepLink = new URL(provider.headers.get("location")!);

      await expect(
        service.completeConnect({
          state: deepLink.searchParams.get("state")!,
          code: deepLink.searchParams.get("code")!,
        }),
      ).rejects.toThrow(/keychain locked/u);
      await new Promise((resolve) => setImmediate(resolve));
      expect(unhandled).toEqual([]);
      expect(finishes).toEqual([{ ok: false, error: "keychain locked" }]);
    } finally {
      process.off("unhandledRejection", record);
    }
  });

  it("falls back to the relay hand-off page when the server refuses a custom scheme", async () => {
    const strict = await startOAuthMcpServer({ allowCustomScheme: false });
    try {
      const service = create({ relayBaseUrl: () => "https://relay.example.test" });
      await service.initialize();
      const installed = await service.install(await service.resolve(strict.mcpUrl));
      const flow = await service.startConnect(installed.id, "deep_link", null);
      expect(flow.redirectKind).toBe("relay");
      expect(new URL(flow.authorizeUrl).searchParams.get("redirect_uri")).toBe(
        "https://relay.example.test/mcp/oauth/callback",
      );
      flow.cancel();
    } finally {
      await strict.close();
    }
  });

  it("times out a sign-in after the flow limit", async () => {
    const service = create({ flowTimeoutMs: 200 });
    await service.initialize();
    const finished: { reason: string | null }[] = [];
    service.onConnectFinished((event) => finished.push(event));
    const installed = await service.install(await service.resolve(oauth.mcpUrl));
    await service.startConnect(installed.id, "loopback", null);
    await expect.poll(() => finished[0]?.reason, { timeout: 3000 }).toBe("timeout");
  });

  it("refreshes an expired access token without asking again", async () => {
    const shortLived = await startOAuthMcpServer({ tokenTtlSeconds: 1 });
    try {
      const service = create();
      await service.initialize();
      const installed = await service.install(await service.resolve(shortLived.mcpUrl));
      const flow = await service.startConnect(installed.id, "loopback", null);
      const provider = await fetch(flow.authorizeUrl, { redirect: "manual" });
      await fetch(provider.headers.get("location")!);
      await flow.result;
      await expect.poll(() => service.status(installed.id).status).toBe("ready");
      await new Promise((resolve) => setTimeout(resolve, 1200));
      await service.connection(installed.id).stop();
      const result = await service.callTool(installed.id, "get_flow", { id: "9" });
      expect(textOf(result)).toBe("flow 9");
      expect(
        shortLived.requests.some((request) => request.body.includes("grant_type=refresh_token")),
      ).toBe(true);
      // A revoked refresh token: needs_sign_in, the card comes back when an agent needs it.
      shortLived.revokeAll();
      await service.connection(installed.id).stop();
      await expect(service.callTool(installed.id, "get_flow", { id: "1" })).rejects.toThrow(
        /needs sign-in/u,
      );
      expect(service.status(installed.id).status).toBe("needs_sign_in");
    } finally {
      await shortLived.close();
    }
  });

  it("keeps per-agent using lists, builds the instruction block and the tools version (A46.6)", async () => {
    const service = create();
    await service.initialize();
    await service.install(await service.resolve("com.testdesign/mcp"));
    await service.use("agent-1", "test_design");
    const first = mcpManagerInstruction(service, "agent-1");
    expect(first).toContain("MCP servers you use: test_design (3 tools, mcp__test_design__*)");
    const second = mcpManagerInstruction(service, "agent-2");
    expect(second).toContain("Installed, not used by you");
    expect(second).toContain(
      "- test_design — Test Design: Design references for onboarding screens",
    );
    expect(service.toolsVersion("agent-2")).toBe("");
    expect(service.toolsVersion("agent-1")).toContain("test_design=list_screens");
    // A second daemon start reads the same lists.
    const reopened = create();
    await reopened.initialize();
    expect(reopened.using("agent-1")).toEqual(["test_design"]);
  });

  it("caps the not-used list at 20 lines", async () => {
    const service = create();
    await service.initialize();
    const base = await service.resolve("com.testdesign/mcp");
    for (let index = 0; index < 23; index++)
      await service.store.put({
        id: `s${index}`,
        name: `Server ${index}`,
        publisher: null,
        sourceUrl: null,
        sourceKind: "url",
        official: false,
        registryName: null,
        version: null,
        launch: base.launch,
        fields: [],
        authKind: "none",
        description: null,
        autoUseWhen: "test",
        userUseWhen: null,
        tools: [],
        instructions: null,
        installedAt_ms: 0,
      });
    const block = mcpManagerInstruction(service, "agent-1");
    expect(block.split("\n").filter((line) => line.startsWith("- s"))).toHaveLength(20);
    expect(block).toContain("… 3 more: mcp_catalog for the rest");
  });

  it("removes: stops the process, deletes secrets, drops it from agents; reinstall asks again (A46.9)", async () => {
    const service = create();
    await service.initialize();
    const plan = await service.resolve(`node ${STDIO_SERVER}`);
    plan.fields = [
      {
        name: "TEST_API_KEY",
        label: "TEST_API_KEY",
        description: null,
        kind: "env",
        required: true,
        secret: true,
        format: null,
      },
    ];
    await service.install(plan, "notes");
    await service.saveValues("notes", { TEST_API_KEY: "sk-remove-me-999" }, null);
    await service.use("agent-1", "notes");
    expect(service.status("notes").status).toBe("ready");
    const agentEvents: string[][] = [];
    service.onAgentChange((_agentId, ids) => agentEvents.push(ids));
    await service.remove("notes");
    expect(service.store.get("notes")).toBeUndefined();
    expect(service.using("agent-1")).toEqual([]);
    expect(agentEvents).toEqual([[]]);
    expect(await service.secrets.value("notes", "TEST_API_KEY")).toBeNull();
    expect(service.toolsVersion("agent-1")).toBe("");
    expect(mcpManagerInstruction(service, "agent-1")).not.toContain("notes");
    await expect(service.callTool("notes", "echo", { text: "x" })).rejects.toThrow(
      /not installed/u,
    );
    // A token for the old card is gone: the install card must be confirmed again.
    const proposal = service.propose(plan);
    service.cancelProposal(proposal.token);
    await expect(service.confirm(proposal.token)).rejects.toThrow(/expired/u);
  });

  it("stops an idle server and starts it again on the next call", async () => {
    const service = create({ idleStopMs: 150 });
    await service.initialize();
    await service.install(await service.resolve(`node ${STDIO_SERVER}`), "notes");
    expect(service.status("notes").status).toBe("ready");
    await expect.poll(() => service.status("notes").status, { timeout: 3000 }).toBe("stopped");
    expect(textOf(await service.callTool("notes", "echo", { text: "again" }))).toBe("echo: again");
    expect(service.status("notes").status).toBe("ready");
  });

  it("reports a server that fails to start", async () => {
    const service = create();
    await service.initialize();
    const plan = await service.resolve(`node ${path.join(home, "missing.mjs")}`);
    const summary = await service.install(plan, "broken");
    expect(summary.status).toBe("error");
    await expect(service.callTool("broken", "echo", {})).rejects.toThrow(
      /Broken|broken|failed to start/u,
    );
  });

  /** A record as an install of this plan writes it, without starting the server. */
  async function putInstalled(service: McpManagerService, plan: InstallPlan, id: string) {
    await service.store.put({
      id,
      name: plan.name,
      publisher: plan.publisher,
      sourceUrl: plan.sourceUrl,
      sourceKind: plan.sourceKind,
      official: plan.official,
      registryName: plan.registryName,
      version: plan.version,
      launch: plan.launch,
      fields: plan.fields,
      authKind: "none",
      description: plan.description,
      autoUseWhen: "",
      userUseWhen: null,
      tools: [],
      instructions: null,
      installedAt_ms: Date.now(),
    });
  }

  it("installs a server once per host: the same command, package or URL matches it", async () => {
    const service = create();
    await service.initialize();
    const plan = await service.resolve(`node ${STDIO_SERVER}`);
    const first = await service.install(plan);
    expect(first.id).toBe("stdio_server");
    const again = await service.resolve(`node  ${STDIO_SERVER}`);
    expect(service.installedMatch(again)).toMatchObject({
      kind: "same",
      record: { id: "stdio_server" },
    });
    expect(service.idFor(again)).toBe("stdio_server");
    expect(service.installedMatch(await service.resolve(`node ${STDIO_SERVER} --other`))).toBe(
      null,
    );

    registry.npm["@acme/notes-mcp"] = "2.3.1";
    await putInstalled(service, await service.resolve("npx @acme/notes-mcp"), "notes");
    expect(
      service.installedMatch(await service.resolve("npx -y @acme/notes-mcp@2.3.1")),
    ).toMatchObject({ kind: "same", record: { id: "notes" } });
    expect(service.installedMatch(await service.resolve("bunx @acme/notes-mcp@2.3.1"))?.kind).toBe(
      "same",
    );

    const remote = await service.resolve(plain.mcpUrl);
    await putInstalled(service, remote, "remote");
    expect(service.installedMatch(await service.resolve(`${plain.mcpUrl}/`))).toMatchObject({
      kind: "same",
      record: { id: "remote" },
    });
    expect(service.list()).toHaveLength(3);
  });

  it("treats another pinned version of an installed package as an update", async () => {
    const service = create();
    await service.initialize();
    registry.npm["@acme/notes-mcp"] = "2.3.1";
    await putInstalled(service, await service.resolve("npx @acme/notes-mcp"), "notes");
    registry.npm["@acme/notes-mcp"] = "2.4.0";
    const newer = await service.resolve("npx @acme/notes-mcp");
    expect(service.installedMatch(newer)).toMatchObject({
      kind: "update",
      record: { id: "notes" },
    });
    const card = service.propose(newer).card;
    expect(card).toMatchObject({
      id: "notes",
      replaces: true,
      version: "2.4.0",
      previousVersion: "2.3.1",
    });
    expect(installTitle(card)).toBe("Update Notes MCP to 2.4.0?");
    expect(installTitle(service.propose(await service.resolve(`node ${STDIO_SERVER}`)).card)).toBe(
      "Install Stdio Server MCP?",
    );
  });

  it("an approved registry update replaces the installed entry", async () => {
    const service = create();
    await service.initialize();
    await service.install(await service.resolve("com.testdesign/mcp"));
    expect(service.installedMatch(await service.resolve("com.testdesign/mcp"))?.kind).toBe("same");
    registry.entries[0]!.version = "1.5.0";
    const proposal = service.propose(await service.resolve("com.testdesign/mcp"));
    expect(proposal.card).toMatchObject({ id: "test_design", replaces: true, version: "1.5.0" });
    const updated = await service.confirm(proposal.token);
    expect(updated).toMatchObject({ id: "test_design", version: "1.5.0", status: "ready" });
    expect(service.list().map((server) => server.id)).toEqual(["test_design"]);
  });

  it("resolves links and commands; unofficial sources are flagged (A46.2)", async () => {
    const service = create();
    registry.npm["@acme/notes-mcp"] = "2.3.1";
    const npx = await service.resolve("npx @acme/notes-mcp");
    expect(npx.launch).toMatchObject({ command: "npx", args: ["-y", "@acme/notes-mcp@2.3.1"] });
    expect(npx.official).toBe(false);
    const url = await service.resolve(plain.mcpUrl.replace("/mcp", "/other"));
    expect(url.official).toBe(false);
    await expect(service.resolve("http://example.invalid/mcp")).rejects.toThrow(/HTTPS/u);
    await expect(service.resolve("docker run -i acme/notes")).rejects.toThrow(/Pin the image/u);
    // Registry remotes over plain HTTP on another host are not offered (spec 46.5).
    registry.entries.push({
      name: "com.insecure/mcp",
      description: "Plain HTTP remote.",
      version: "1.0.0",
      remotes: [{ type: "streamable-http", url: "http://insecure.example.test/mcp" }],
    });
    await expect(service.resolve("com.insecure/mcp")).rejects.toThrow(/no runnable package/u);
    const registryLink = await service.resolve(
      `${registry.url}/v0.1/servers/com.testdesign%2Fmcp/versions/latest`,
    );
    expect(registryLink.official).toBe(true);
  });
});
