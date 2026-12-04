import { Session } from "node:inspector/promises";
import { createPluginHosts } from "./hosts";
import { expect, test, vi } from "vitest";

// The plugin host graph reaches expo-router, whose CommonJS build requires react-native's Flow
// source, which Node cannot parse. Nothing here navigates.
vi.mock("expo-router", () => ({ router: { push: vi.fn(), navigate: vi.fn() } }));
vi.mock("expo-router/react-navigation", () => ({ useIsFocused: () => true }));
import { createJAgentDeskApi } from "@jagentdesk/client";
import { DaemonClient } from "@jagentdesk/client/internal/daemon-client";
import { PluginRegistry } from "./registry";

function registry() {
  const client = new DaemonClient({ url: "ws://127.0.0.1:1/ws", clientId: "plugin-lifetime-test" });
  const released: string[] = [];
  const plugins = new PluginRegistry({
    version: "0.8.0",
    isExecutionApproved: null,
    createRuntime: (installation) => {
      const api = createJAgentDeskApi(client);
      return {
        openScreen() {},
        composers: () => [],
        playAudio: async () => {},
        hosts: createPluginHosts(
          {
            getHosts: () => [],
            getSnapshot: () => null,
            subscribeAll: () => () => {},
            subscribeHostList: () => () => {},
          },
          installation.lifetime.signal,
        ),
        jagentdesk: {
          ...api,
          dispose: async () => {
            released.push(installation.id);
            await api.dispose();
          },
        },
        rpc: async () => {
          throw new Error("Unexpected plugin RPC");
        },
        openSurface: () => {},
        openSettings: () => {},
        openPanel: () => {},
        addComposerPill: () => ({ update() {}, remove() {} }),
        addHeaderButton: () => ({ update() {}, remove() {} }),
        subscribe: () => {
          throw new Error("Subscriptions are not used here");
        },
        workspaceLayout: () => {
          throw new Error("Workspace layouts are not used here");
        },
      };
    },
  });
  return { client, released, plugins };
}

function catalog(id: string, body: string) {
  return {
    id,
    requirements: { jagentdesk: ">=0.8.0" },
    clientBundle: `(function() { return { default: function(plugin) { ${body} } }; })`,
  };
}

test("failed plugin initialization disposes its API scope", async () => {
  const h = registry();
  h.plugins.installCatalog("host", [catalog("failed", 'throw new Error("setup failed");')], {
    client: h.client,
    audio: { play: async () => 0 },
  });
  await expect.poll(() => h.released).toEqual(["failed"]);
  expect(h.plugins.getSnapshot()).toEqual([]);
});

test("unloading releases the API even when plugin cleanup throws, preserving another plugin", async () => {
  const h = registry();
  const failing = catalog("failing", 'return function() { throw new Error("cleanup failed"); };');
  const surviving = catalog("surviving", "return function() {};");
  h.plugins.installCatalog("host", [failing, surviving], {
    client: h.client,
    audio: { play: async () => 0 },
  });
  h.plugins.installCatalog("host", [surviving], {
    client: h.client,
    audio: { play: async () => 0 },
  });
  await expect.poll(() => h.released).toEqual(["failing"]);
  expect(h.plugins.getSnapshot().map((plugin) => plugin.id)).toEqual(["surviving"]);
  h.plugins.removeHost("host");
  await expect.poll(() => h.released).toEqual(["failing", "surviving"]);
});

test("an invalid async client entry is disposed and its rejected continuation is observed", async () => {
  const h = registry();
  h.plugins.installCatalog(
    "host",
    [catalog("async-entry", 'return Promise.reject(new Error("asynchronous setup failed"));')],
    { client: h.client, audio: { play: async () => 0 } },
  );
  await expect.poll(() => h.released).toEqual(["async-entry"]);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(h.plugins.getSnapshot()).toEqual([]);
});

test("reloading a plugin releases the previous installation", async () => {
  const h = registry();
  const options = { client: h.client, audio: { play: async () => 0 } };
  const entry = catalog("reloaded", "return function() {};");
  h.plugins.installCatalog("host", [entry], options);
  // The published snapshot is a copy. Its lifetime belongs to the installation itself.
  const previous = new WeakRef(h.plugins.getSnapshot()[0]!.lifetime);

  h.plugins.installCatalog("host", [entry], { ...options, replacePluginId: entry.id });
  expect(h.plugins.getSnapshot()[0]?.lifetime).not.toBe(previous.deref());

  const inspector = new Session();
  inspector.connect();
  try {
    await new Promise<void>((resolve) => setImmediate(resolve));
    await inspector.post("HeapProfiler.collectGarbage");
    expect(previous.deref() === undefined).toBe(true);
    expect(h.plugins.getSnapshot()).toHaveLength(1);
  } finally {
    inspector.disconnect();
    h.plugins.removeHost("host");
  }
});
