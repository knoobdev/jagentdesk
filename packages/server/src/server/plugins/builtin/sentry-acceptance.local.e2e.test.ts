import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import pino from "pino";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { DaemonClient } from "../../test-utils/daemon-client.js";
import {
  createTestJAgentDeskDaemon,
  type TestJAgentDeskDaemon,
} from "../../test-utils/jagentdesk-daemon.js";

// Spec 44.4 A44.2, A44.3, A44.5, A44.6 against a real self-hosted Sentry (docs/sentry.md "Trying it
// locally"). Runs only when JAGENTDESK_SENTRY_E2E is set:
//   JAGENTDESK_SENTRY_E2E='{"url":"http://127.0.0.1:19000","org":"jad-test","project":"web-js",
//     "readToken":"…","triageToken":"…","ownerToken":"…"}'
// The fake agent client stands in for a model: tools are called directly over /mcp/agents and the
// permission card goes through the agent manager and the WebSocket response like a real one.

interface E2eEnv {
  url: string;
  org: string;
  project: string;
  readToken: string;
  triageToken: string;
  ownerToken: string;
}

const raw = process.env.JAGENTDESK_SENTRY_E2E;
const env: E2eEnv | null = raw ? (JSON.parse(raw) as E2eEnv) : null;

let daemon: TestJAgentDeskDaemon;
let client: DaemonClient;
const logLines: string[] = [];

async function connectClient() {
  await client?.close();
  client = new DaemonClient({ url: `ws://127.0.0.1:${daemon.port}/ws`, appVersion: "0.12.5" });
  await client.connect();
}

async function withMcp<T>(agentId: string, run: (mcp: Client) => Promise<T>): Promise<T> {
  const mcp = new Client({ name: "sentry-acceptance", version: "1" });
  await mcp.connect(
    new StreamableHTTPClientTransport(
      new URL(`http://127.0.0.1:${daemon.port}/mcp/agents?callerAgentId=${agentId}`),
    ),
  );
  try {
    return await run(mcp);
  } finally {
    await mcp.close();
  }
}

async function toolNames(agentId: string): Promise<string[]> {
  return withMcp(agentId, async (mcp) => (await mcp.listTools()).tools.map(({ name }) => name));
}

async function callTool(agentId: string, name: string, args: Record<string, unknown>) {
  return withMcp(agentId, async (mcp) => {
    const result = (await mcp.callTool({ name, arguments: args })) as {
      content: { type: string; text: string }[];
      isError?: boolean;
    };
    return { text: result.content.map((part) => part.text).join("\n"), isError: result.isError };
  });
}

async function newAgent() {
  return daemon.daemon.agentManager.createAgent(
    { provider: "codex", cwd: daemon.jagentdeskHome },
    undefined,
    {},
  );
}

async function sentryApi(token: string, pathname: string, init?: RequestInit) {
  const response = await fetch(`${env!.url}/api/0${pathname}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
  });
  return response.json() as Promise<Record<string, unknown>>;
}

/** Answers the next permission card of `agentId` through the WebSocket, like the app. */
async function answerNextCard(agentId: string, behavior: "allow" | "deny") {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const agent = daemon.daemon.agentManager.getAgent(agentId);
    const pending = agent ? [...agent.pendingPermissions.values()] : [];
    if (pending.length > 0) {
      const card = pending[0];
      await client.respondToPermission(
        agentId,
        card.id,
        behavior === "allow" ? { behavior: "allow" } : { behavior: "deny", message: "Denied" },
      );
      return card;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("No permission card appeared");
}

function homeText(dir: string): string {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name))
    .filter((file) => !file.endsWith(".sqlite") && !file.includes("node_modules"))
    .map((file) => {
      try {
        return readFileSync(file, "utf8");
      } catch {
        return "";
      }
    })
    .join("\n");
}

describe.skipIf(!env)("Sentry built-in acceptance (local self-hosted Sentry)", () => {
  beforeAll(async () => {
    daemon = await createTestJAgentDeskDaemon({
      logger: pino({ level: "debug" }, { write: (line: string) => logLines.push(line) }),
    });
    await connectClient();
  }, 60_000);
  afterAll(async () => {
    await client?.close();
    await daemon?.close();
  });

  test("A44.6: plugin off → no sentry_* tools and sentry.* RPCs answer plugin_disabled", async () => {
    const plugins = await client.listBuiltinPlugins();
    expect(plugins.find((plugin) => plugin.id === "sentry")).toMatchObject({ enabled: false });
    expect(client.getLastServerInfoMessage()?.features?.sentry).not.toBe(true);
    const agent = await newAgent();
    expect((await toolNames(agent.id)).filter((name) => name.startsWith("sentry_"))).toEqual([]);
    // `client.sentry()` refuses before sending while the feature flag is off; an old client that
    // sends anyway gets plugin_disabled from the daemon.
    const unchecked = client as unknown as {
      sendNamespacedCorrelatedSessionRequest(params: {
        message: { type: string };
        timeout?: number;
      }): Promise<unknown>;
    };
    await expect(
      unchecked.sendNamespacedCorrelatedSessionRequest({
        message: { type: "sentry.connections.list.request" },
        timeout: 10_000,
      }),
    ).rejects.toMatchObject({ code: "plugin_disabled" });
    // The same session keeps working after the switch: no reconnect (spec 36.3).
    await client.setBuiltinPlugin("sentry", true);
    for (let attempt = 0; attempt < 100; attempt += 1) {
      if (client.getLastServerInfoMessage()?.features?.sentry === true) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(client.getLastServerInfoMessage()?.features?.sentry).toBe(true);
    const listed = await client.sentry("sentry.connections.list.request", {});
    expect(listed).toMatchObject({ error: null, connections: [] });
  });

  test("A44.5: auth token connection — wrong token Unauthorized, read token Read only, no leak", async () => {
    const wrong = await client.sentry("sentry.connections.save.request", {
      connection: {
        id: "",
        name: "Wrong",
        url: env!.url,
        authMethod: "token",
        token: "sntryu_wrong",
      },
    });
    expect(wrong.connection).toMatchObject({ status: "unauthorized" });
    expect(wrong.connection?.lastError).toMatch(/Unauthorized/u);
    await client.sentry("sentry.connections.delete.request", { id: wrong.connection!.id });

    const saved = await client.sentry("sentry.connections.save.request", {
      connection: {
        id: "",
        name: "Local read",
        url: env!.url,
        authMethod: "token",
        token: env!.readToken,
      },
    });
    expect(saved.connection).toMatchObject({
      status: "connected",
      access: "read_only",
      canTriage: false,
      organization: { slug: env!.org },
    });
    const listed = await client.sentry("sentry.connections.list.request", {});
    expect(JSON.stringify(listed)).not.toContain(env!.readToken);
  });

  test("A44.2: read-only agent finds the newest error issue of the project and names exception + app frame", async () => {
    const agent = await newAgent();
    const names = await toolNames(agent.id);
    expect(names.filter((name) => name.startsWith("sentry_")).sort()).toEqual(
      [
        "sentry_get_event",
        "sentry_get_issue",
        "sentry_get_release",
        "sentry_get_trace",
        "sentry_issue_tag_values",
        "sentry_list_alerts",
        "sentry_list_crons",
        "sentry_list_issue_events",
        "sentry_list_projects",
        "sentry_list_releases",
        "sentry_list_replays",
        "sentry_search_events",
        "sentry_search_issues",
      ].sort(),
    );
    const search = await callTool(agent.id, "sentry_search_issues", {
      projects: [env!.project],
      query: "is:unresolved level:error error.type:TypeError",
      sort: "new",
      statsPeriod: "14d",
    });
    expect(search.isError).toBeFalsy();
    const found = JSON.parse(search.text) as { issues: { shortId: string; title: string }[] };
    const issue = found.issues.find((entry) => entry.title.includes("reading 'amount'"));
    expect(issue).toBeDefined();
    const detail = await callTool(agent.id, "sentry_get_issue", { issue: issue!.shortId });
    expect(detail.isError).toBeFalsy();
    const body = JSON.parse(detail.text) as {
      latestEvent: {
        exceptions: {
          type: string;
          value: string;
          frames: { function?: string; file?: string; inApp: boolean; context?: string[] }[];
        }[];
      };
    };
    const exception = body.latestEvent.exceptions.at(-1)!;
    expect(exception.type).toBe("TypeError");
    expect(exception.value).toContain("reading 'amount'");
    const appFrames = exception.frames.filter((frame) => frame.inApp);
    expect(appFrames.at(-1)).toMatchObject({
      file: expect.stringContaining("cart.js"),
      inApp: true,
    });
    expect(appFrames.at(-1)?.context?.join("\n")).toContain("item.price.amount");
    // A44.5: PII is masked for agents.
    expect(detail.text).not.toMatch(/@shop\.jad\.test/u);
    expect(detail.text).not.toContain("192.0.2.44");
    // A44.5: the token is in no log line and no file outside the encrypted secret store.
    expect(logLines.join("\n")).not.toContain(env!.readToken);
    const home = homeText(daemon.jagentdeskHome).replace(
      readFileSync(path.join(daemon.jagentdeskHome, "builtin-plugins", "secrets.json"), "utf8"),
      "",
    );
    expect(home).not.toContain(env!.readToken);
  });

  test("A44.3: Can triage — resolve via the permission card; a denied card leaves it unresolved", async () => {
    const list = await client.sentry("sentry.connections.list.request", {});
    for (const connection of list.connections)
      await client.sentry("sentry.connections.delete.request", { id: connection.id });
    const saved = await client.sentry("sentry.connections.save.request", {
      connection: {
        id: "",
        name: "Local triage",
        url: env!.url,
        authMethod: "token",
        token: env!.triageToken,
      },
    });
    expect(saved.connection).toMatchObject({ access: "can_triage" });
    const agent = await newAgent();
    const names = await toolNames(agent.id);
    expect(names).toContain("sentry_update_issue");
    expect(names).toContain("sentry_add_issue_comment");
    const issues = (await sentryApi(
      env!.ownerToken,
      `/organizations/${env!.org}/issues/?query=is:unresolved%20RangeError&statsPeriod=14d`,
    )) as unknown as { id: string; shortId: string; status: string }[];
    const target = issues[0];
    expect(target).toBeDefined();

    const denied = callTool(agent.id, "sentry_update_issue", {
      issues: [target.shortId],
      action: "resolve",
    });
    const deniedCard = await answerNextCard(agent.id, "deny");
    expect(deniedCard).toMatchObject({
      name: "sentry_update_issue",
      title: `Resolve Sentry issue ${target.shortId}`,
    });
    expect((await denied).isError).toBe(true);
    expect(
      (await sentryApi(env!.ownerToken, `/organizations/${env!.org}/issues/${target.id}/`)).status,
    ).toBe("unresolved");

    const allowed = callTool(agent.id, "sentry_update_issue", {
      issues: [target.shortId],
      action: "resolve",
    });
    await answerNextCard(agent.id, "allow");
    const result = await allowed;
    expect(result.isError).toBeFalsy();
    expect(
      (await sentryApi(env!.ownerToken, `/organizations/${env!.org}/issues/${target.id}/`)).status,
    ).toBe("resolved");
    // Put the sample issue back for the cockpit.
    await sentryApi(env!.ownerToken, `/organizations/${env!.org}/issues/${target.id}/`, {
      method: "PUT",
      body: JSON.stringify({ status: "unresolved", substatus: "ongoing" }),
    });
  });
});
