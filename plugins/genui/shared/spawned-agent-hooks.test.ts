// The create and session-open hooks, run against a fake host that is either older or newer.
import { describe, expect, it } from "vitest";
import contribute from "../index.server";
import { GENUI_MARKER } from "./instructions";
import { genuiSettings } from "./settings";

type Hook = (input: { request: any }) => Promise<any>;

function setup(skipSpawnedAgents: boolean) {
  const hooks = new Map<string, Hook>();
  const values = genuiSettings.schema.parse({ skipSpawnedAgents });
  const server: any = {
    registerSettings: () => ({
      read: async () => ({ status: "ready", revision: "1", values }),
      subscribe: () => () => undefined,
    }),
    before: (name: string, hook: Hook) => hooks.set(name, hook),
    on: () => () => undefined,
    handle: () => undefined,
  };
  contribute(server);
  return { create: hooks.get("agent.create")!, open: hooks.get("agent.session_open")! };
}

const config = { provider: "claude", cwd: "/tmp" };
const openBase = { agentId: "a1", tools: [], env: {}, mcpServers: {} };
const child = { "jagentdesk.parent-agent-id": "parent" };

// What a host gives the plugin, by version: 0.14/0.15 have neither field, 0.16/0.17 have metadata,
// 0.18+ have metadata and workspaceId and honor appendSystemPrompt at open.
const olderHost = { config };
const midHost = { config, metadata: {} };
const newerHost = { config, metadata: {}, workspaceId: null };

describe("older host (no metadata, no appendSystemPrompt)", () => {
  it("keeps create-time instructions even with the setting on", async () => {
    const { create } = setup(true);
    for (const request of [olderHost, midHost]) {
      const result = await create({ request });
      expect(result.config.systemPrompt).toContain(GENUI_MARKER);
      expect(result.metadata?.["genui.deferredInstructions"]).toBeUndefined();
    }
  });
  it("opens without metadata and without throwing, adding only the tool", async () => {
    const { open } = setup(true);
    const result = await open({ request: { ...openBase, labels: child } });
    expect(result.appendSystemPrompt).toBeUndefined();
    expect(result.tools).toHaveLength(1);
  });
});

describe("newer host", () => {
  it("defers a create-time prompt when the setting is on, and delivers it to top-level agents at open", async () => {
    const { create, open } = setup(true);
    const created = await create({ request: newerHost });
    expect(created.config.systemPrompt).toBeUndefined();
    expect(created.metadata).toEqual({ "genui.deferredInstructions": true });
    const opened = await open({ request: { ...openBase, labels: {}, metadata: created.metadata } });
    expect(opened.appendSystemPrompt?.join("\n")).toContain(GENUI_MARKER);
  });
  it("skips a child agent at open", async () => {
    const { create, open } = setup(true);
    const created = await create({ request: newerHost });
    const opened = await open({ request: { ...openBase, labels: child, metadata: created.metadata } });
    expect(opened.appendSystemPrompt).toBeUndefined();
  });
  it("keeps the reference for a usage-router handoff", async () => {
    const { create, open } = setup(true);
    const created = await create({ request: newerHost });
    const labels = { ...child, "usage-router": "handoff" };
    const opened = await open({ request: { ...openBase, labels, metadata: created.metadata } });
    expect(opened.appendSystemPrompt?.join("\n")).toContain(GENUI_MARKER);
  });
  it("behaves as before when the setting is off", async () => {
    const { create, open } = setup(false);
    const created = await create({ request: newerHost });
    expect(created.config.systemPrompt).toContain(GENUI_MARKER);
    const opened = await open({ request: { ...openBase, labels: child, metadata: created.metadata } });
    expect(opened.appendSystemPrompt).toBeUndefined();
  });
});
