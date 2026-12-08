import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
// eslint-disable-next-line no-restricted-imports -- verify plugin runtime does not leak raw ReactNative.
import * as ReactNative from "react-native";
import { describe, expect, it, vi } from "vitest";

// The module graph reaches expo-router, whose CommonJS build requires react-native's Flow source,
// which Node cannot parse. Nothing here navigates.
vi.mock("expo-router", () => ({ router: { push: vi.fn(), navigate: vi.fn() } }));
vi.mock("expo-router/react-navigation", () => ({ useIsFocused: () => true }));
import {
  OMITTED_REACT_NATIVE_EXPORTS,
  createPluginReactNativeRuntime,
  runPluginClientBundle,
  type PluginClientRuntime,
} from "./evaluate";
import type { EvaluatedPlugin } from "./types";

// evaluate -> themes -> registry -> client-runtime pulls in host modules whose raw
// react-native Flow sources do not load under Vitest. These tests never start a registry.
vi.mock("./client-runtime", () => ({
  createPluginClientRuntime: () => ({}),
}));

const runtime = {
  jagentdesk: {},
  async rpc() {},
  openSettings() {},
  openSurface() {},
  openPanel() {},
  addHeaderButton() {
    return { update() {}, remove() {} };
  },
  addComposerPill() {
    return { update() {}, remove() {} };
  },
} as unknown as PluginClientRuntime;

function evaluatePluginClientBundle(id: string, source: string) {
  return runPluginClientBundle({ serverId: "test-host", pluginId: id }, source, runtime);
}

/** The plugin's Command Center items that run `onSelect` rather than an action. */
function selectItems(plugin: Pick<EvaluatedPlugin, "commandCenterItems">) {
  return plugin.commandCenterItems.flatMap((item) => ("action" in item ? [] : [item]));
}

function bundle(body: string): string {
  return `(function(require) {
    const module = { exports: {} };
    module.exports.default = function(plugin) { ${body}; return function() {}; };
    return module.exports;
  })`;
}

describe("evaluatePluginClientBundle", () => {
  it("releases button registrations when client setup throws", () => {
    let active = 0;
    function addButton() {
      active++;
      return {
        update() {},
        remove() {
          active--;
        },
      };
    }
    expect(() =>
      runPluginClientBundle(
        { serverId: "test-host", pluginId: "failed-buttons" },
        bundle(`
      plugin.addHeaderButton({ id: "header", workspaceId: "workspace", button: { title: "Header", icon: "Scan", behavior: { kind: "action", onPress() {} } } });
      plugin.addComposerPill({ id: "pill", workspaceId: "workspace", agentId: "agent", button: { title: "Pill", icon: "Scan", behavior: { kind: "action", onPress() {} } } });
      throw new Error("Setup failed");
    `),
        { ...runtime, addHeaderButton: addButton, addComposerPill: addButton },
      ),
    ).toThrow("Setup failed");
    expect(active).toBe(0);
  });

  it("accepts memoized settings screens", () => {
    const plugin = evaluatePluginClientBundle(
      "settings",
      bundle(`
        const Component = require("react").memo(function Settings() { return null; });
        plugin.addSettingsScreen({ id: "display", title: "Display", icon: "Settings", Component });
      `),
    );
    expect(plugin.settingsScreens.map((screen) => screen.id)).toEqual(["display"]);
  });

  it("returns idempotent removers for every client registration", () => {
    let pillCount = 0;
    const plugin = runPluginClientBundle(
      { serverId: "test-host", pluginId: "removals" },
      bundle(`
        function Component() { return null; }
        const schema = { safeParse(value) { return { success: true, data: value }; } };
        globalThis.__pluginRemovals = [
          plugin.addSurface("main", Component),
          plugin.addSettingsScreen({ id: "display", title: "Display", icon: "Settings", Component }),
          plugin.addSidebarItem({ id: "main", title: "Main", icon: "Blocks", surface: "main" }),
          plugin.addWorkspacePanel({ id: "panel", title: "Panel", icon: "Blocks", context: "workspace", Component }),
          plugin.addCommandCenterItem({ id: "command", title: "Command", icon: "Blocks", context: "global", onSelect() {} }),
          plugin.addSlashCommand({ name: "review", description: "Review", argumentHint: "", context: "workspace", onSubmit() {} }),
          plugin.addComposerPill({ id: "pill", workspaceId: "workspace", agentId: "agent", button: { title: "Pill", icon: "Scan", behavior: { kind: "action", onPress() {} } } }).remove,
          plugin.addAttachmentSource({ id: "issues", title: "Issues", icon: "Blocks", pickerTitle: "Attach issue", searchPlaceholder: "Search", search: { name: "issues.search", input: {}, output: {} } }),
          plugin.addTheme({ id: "night", name: "Night", appearance: "dark", colors: { background: "#000", foreground: "#fff", raised: "#111", control: "#222", border: "#333", mutedForeground: "#aaa", ring: "#555" } }),
          plugin.addTimelineTransformer({ id: "transformer", query: { itemType: "tool_call" }, transform() { return { items: [] }; } }),
          plugin.addTimelineRenderer({ kind: "card", version: 1, schema, Component }),
          plugin.onNotificationOpen(function handleOpen() {}),
        ];
      `),
      {
        ...runtime,
        addComposerPill() {
          pillCount += 1;
          return {
            update() {},
            remove() {
              pillCount -= 1;
            },
          };
        },
      },
    );
    const removals = Reflect.get(globalThis, "__pluginRemovals") as Array<() => void>;

    expect(
      [
        plugin.surfaces,
        plugin.settingsScreens,
        plugin.sidebarItems,
        plugin.workspacePanels,
        plugin.commandCenterItems,
        plugin.clientSlashCommands,
        plugin.attachmentSources,
        plugin.themes,
        plugin.timelineTransformers,
        plugin.timelineRenderers,
        plugin.notificationOpenHandlers,
      ].every((items) => items.length === 1),
    ).toBe(true);
    expect(pillCount).toBe(1);
    for (const remove of removals) {
      remove();
      remove();
    }
    expect(
      [
        plugin.surfaces,
        plugin.settingsScreens,
        plugin.sidebarItems,
        plugin.workspacePanels,
        plugin.commandCenterItems,
        plugin.clientSlashCommands,
        plugin.attachmentSources,
        plugin.themes,
        plugin.timelineTransformers,
        plugin.timelineRenderers,
        plugin.notificationOpenHandlers,
      ].every((items) => items.length === 0),
    ).toBe(true);
    expect(pillCount).toBe(0);
    Reflect.deleteProperty(globalThis, "__pluginRemovals");
  });

  it.each(["tool_call", "notification"])("collects %s transformers and renderers", (itemType) => {
    const plugin = evaluatePluginClientBundle(
      "reports",
      bundle(`
        function Card() { return null; }
        const schema = { safeParse(value) { return { success: true, data: value }; } };
        plugin.addTimelineTransformer({
          id: "test-report",
          query: { itemType: "${itemType}" },
          transform() { return { items: [] }; },
        });
        plugin.addTimelineRenderer({
          kind: "test-report",
          version: 1,
          schema,
          Component: Card,
        });
      `),
    );

    expect(plugin.timelineTransformers.map(({ id, query }) => ({ id, query }))).toEqual([
      { id: "test-report", query: { itemType } },
    ]);
    expect(plugin.timelineRenderers.map(({ kind, version }) => ({ kind, version }))).toEqual([
      { kind: "test-report", version: 1 },
    ]);
  });

  it("rejects unknown timeline item types", () => {
    expect(() =>
      evaluatePluginClientBundle(
        "reports",
        bundle(`
          plugin.addTimelineTransformer({
            id: "bad-query",
            query: { itemType: "settled" },
            transform() { return { items: [] }; },
          });
        `),
      ),
    ).toThrow("Timeline transformer bad-query has invalid item type: settled");
  });

  it("collects a surface and its sidebar placement", () => {
    const plugin = evaluatePluginClientBundle(
      "example",
      bundle(`
        function Surface() { return null; }
        plugin.addSurface("main", Surface);
        plugin.addSidebarItem({ id: "main", title: "Example", icon: "Blocks", surface: "main" });
      `),
    );

    expect(plugin.id).toBe("example");
    expect(plugin.surfaces.map((surface) => surface.id)).toEqual(["main"]);
    expect(plugin.sidebarItems).toEqual([
      { id: "main", title: "Example", icon: "Blocks", surface: "main" },
    ]);
  });

  it("collects a declarative attachment source", () => {
    const plugin = evaluatePluginClientBundle(
      "linear",
      bundle(`
        plugin.addAttachmentSource({
          id: "issues",
          title: "Linear issue",
          icon: "CircleDot",
          pickerTitle: "Attach Linear issue",
          searchPlaceholder: "Search by identifier or title",
          search: { name: "issues.search", input: {}, output: {} },
        });
      `),
    );

    expect(plugin.attachmentSources).toEqual([
      {
        id: "issues",
        title: "Linear issue",
        icon: "CircleDot",
        pickerTitle: "Attach Linear issue",
        searchPlaceholder: "Search by identifier or title",
        search: { name: "issues.search", input: {}, output: {} },
      },
    ]);
  });

  it("collects contextual workspace panels and Command Center items", () => {
    const plugin = evaluatePluginClientBundle(
      "review",
      bundle(`
        function ReviewPanel() { return null; }
        plugin.addWorkspacePanel({
          id: "review",
          title: "Review",
          icon: "Scan",
          context: "agent",
          Component: ReviewPanel,
        });
        plugin.addCommandCenterItem({
          id: "open-review",
          title: "Open review",
          icon: "Scan",
          context: "agent",
          onSelect() {},
        });
      `),
    );

    expect(
      plugin.workspacePanels.map(({ id, title, icon, context, locations }) => ({
        id,
        title,
        icon,
        context,
        locations,
      })),
    ).toEqual([
      {
        id: "review",
        title: "Review",
        icon: "Scan",
        context: "agent",
        locations: ["workspace"],
      },
    ]);
    expect(
      selectItems(plugin).map(({ id, title, icon, context }) => ({
        id,
        title,
        icon,
        context,
      })),
    ).toEqual([{ id: "open-review", title: "Open review", icon: "Scan", context: "agent" }]);
  });

  it("normalizes and validates workspace panel locations", () => {
    const plugin = evaluatePluginClientBundle(
      "review",
      bundle(`
        function ReviewPanel() { return null; }
        plugin.addWorkspacePanel({
          id: "review",
          title: "Review",
          icon: "Scan",
          context: "agent",
          locations: ["workspace", "explorer"],
          Component: ReviewPanel,
        });
      `),
    );
    expect(plugin.workspacePanels[0]?.locations).toEqual(["workspace", "explorer"]);

    for (const [locations, message] of [
      ["[]", "must support at least one location"],
      ['["sidebar"]', "has invalid location: sidebar"],
      ['["explorer", "explorer"]', "has duplicate locations"],
    ] as const) {
      expect(() =>
        evaluatePluginClientBundle(
          "review",
          bundle(`
            function ReviewPanel() { return null; }
            plugin.addWorkspacePanel({
              id: "review",
              title: "Review",
              icon: "Scan",
              context: "agent",
              locations: ${locations},
              Component: ReviewPanel,
            });
          `),
        ),
      ).toThrow(message);
    }
  });

  it("rejects duplicate workspace panel and Command Center ids", () => {
    expect(() =>
      evaluatePluginClientBundle(
        "review",
        bundle(`
          function Panel() { return null; }
          const panel = { id: "review", title: "Review", icon: "Scan", context: "workspace", Component: Panel };
          plugin.addWorkspacePanel(panel);
          plugin.addWorkspacePanel(panel);
        `),
      ),
    ).toThrow("Duplicate workspace panel: review");

    expect(() =>
      evaluatePluginClientBundle(
        "review",
        bundle(`
          const item = { id: "review", title: "Review", icon: "Scan", context: "global", onSelect() {} };
          plugin.addCommandCenterItem(item);
          plugin.addCommandCenterItem(item);
        `),
      ),
    ).toThrow("Duplicate Command Center item: review");
  });

  it("runs the client entry with the full runtime context", () => {
    const plugin = evaluatePluginClientBundle(
      "review",
      bundle(`
        if (!plugin.jagentdesk || !plugin.rpc || !plugin.openSurface || !plugin.openPanel || !plugin.addComposerPill) {
          throw new Error("missing client runtime");
        }
      `),
    );
    expect(plugin.id).toBe("review");
  });

  it("rejects duplicate attachment source ids", () => {
    expect(() =>
      evaluatePluginClientBundle(
        "linear",
        bundle(`
          const source = {
            id: "issues",
            title: "Linear issue",
            icon: "CircleDot",
            pickerTitle: "Attach Linear issue",
            searchPlaceholder: "Search",
            search: { name: "issues.search", input: {}, output: {} },
          };
          plugin.addAttachmentSource(source);
          plugin.addAttachmentSource(source);
        `),
      ),
    ).toThrow("Duplicate attachment source: issues");
  });

  it("collects a contributed theme", () => {
    const plugin = evaluatePluginClientBundle(
      "catppuccin",
      bundle(`
        plugin.addTheme({
          id: "mocha",
          name: "Catppuccin Mocha",
          appearance: "dark",
          colors: {
            background: "#1e1e2e",
            foreground: "#cdd6f4",
            raised: "#313244",
            control: "#45475a",
            border: "#45475a",
            accent: "#cba6f7",
            mutedForeground: "#a6adc8",
            ring: "#6c7086",
          },
        });
      `),
    );

    expect(plugin.themes.map((theme) => [theme.id, theme.name])).toEqual([
      ["mocha", "Catppuccin Mocha"],
    ]);
    expect(plugin.themes[0]?.colors.accent).toBe("#cba6f7");
  });

  it("rejects a theme with a color that is not a hex value", () => {
    expect(() =>
      evaluatePluginClientBundle(
        "catppuccin",
        bundle(`
          plugin.addTheme({
            id: "mocha",
            name: "Catppuccin Mocha",
            appearance: "dark",
            colors: {
              background: "rebeccapurple",
              foreground: "#cdd6f4",
              raised: "#313244",
              control: "#45475a",
              border: "#45475a",
              mutedForeground: "#a6adc8",
              ring: "#6c7086",
            },
          });
        `),
      ),
    ).toThrow("Must be a hex color");
  });

  it("rejects duplicate theme ids", () => {
    expect(() =>
      evaluatePluginClientBundle(
        "catppuccin",
        bundle(`
          const theme = {
            id: "mocha",
            name: "Catppuccin Mocha",
            appearance: "dark",
            colors: {
              background: "#1e1e2e",
              foreground: "#cdd6f4",
              raised: "#313244",
              control: "#45475a",
              border: "#45475a",
              mutedForeground: "#a6adc8",
              ring: "#6c7086",
            },
          };
          plugin.addTheme(theme);
          plugin.addTheme(theme);
        `),
      ),
    ).toThrow("Duplicate theme: mocha");
  });

  it("rejects a sidebar placement whose surface does not exist", () => {
    expect(() =>
      evaluatePluginClientBundle(
        "example",
        bundle(`
          plugin.addSidebarItem({ id: "main", title: "Example", icon: "Blocks", surface: "missing" });
        `),
      ),
    ).toThrow("references missing surface missing");
  });

  it("rejects a bundle without a default contribution function", () => {
    expect(() => evaluatePluginClientBundle("example", `(function() { return {}; })`)).toThrow(
      "must default export a function",
    );
  });

  it("requires a cleanup function", () => {
    expect(() =>
      evaluatePluginClientBundle("example", `(function() { return { default: function() {} }; })`),
    ).toThrow("must return a cleanup function");
  });

  it("provides the host Icon component through @jagentdesk/plugin/client/react-native", () => {
    const plugin = evaluatePluginClientBundle(
      "example",
      `(function(require) {
        const { Icon } = require("@jagentdesk/plugin/client/react-native");
        const module = { exports: {} };
        module.exports.default = function(plugin) {
          plugin.addSurface("main", function Surface() {
            return Icon({ name: "Settings", size: 18, color: "#123456" });
          });
          return function() {};
        };
        return module.exports;
      })`,
    );

    const Component = plugin.surfaces[0]?.Component;
    expect(Component).toBeTypeOf("function");
    const element = (Component as (props: never) => { props: unknown })({} as never);
    expect(element).toMatchObject({ props: { size: 18, color: "#123456" } });
  });

  it("provides JAgentDesk UI through @jagentdesk/plugin/client/react-native", () => {
    const plugin = evaluatePluginClientBundle(
      "example",
      `(function(require) {
        const { Icon, ProviderIcon, Modal, useToast } = require("@jagentdesk/plugin/client/react-native");
        const module = { exports: {} };
        module.exports.default = function(plugin) {
          if (typeof Icon !== "function" || typeof ProviderIcon !== "function" || typeof Modal !== "function" || typeof Modal.Content !== "function" || typeof useToast !== "function") {
            throw new Error("React Native plugin UI is incomplete");
          }
          plugin.addSurface("main", function Surface() { return null; });
          return function() {};
        };
        return module.exports;
      })`,
    );

    expect(plugin.surfaces.map((surface) => surface.id)).toEqual(["main"]);
  });

  it("keeps shared and client runtime exports separate", () => {
    expect(() =>
      evaluatePluginClientBundle(
        "example",
        `(function(require) {
      const shared = require("@jagentdesk/plugin");
      const client = require("@jagentdesk/plugin/client");
      const { ExternalLink } = require("@jagentdesk/plugin/client/ui");
      if (typeof ExternalLink !== "function") throw new Error("ExternalLink");
      for (const name of ["useJAgentDesk", "useRpc", "useSettings", "useAgent", "useWorkspace", "openExternalUrl"]) {
        if (name in shared || typeof client[name] !== "function") throw new Error(name);
      }
      if ("Icon" in shared || typeof shared.PluginAttachmentItemSchema.parse !== "function") throw new Error("shared exports");
      return { default() { return () => {}; } };
    })`,
      ),
    ).not.toThrow();
  });

  it.each([
    "@jagentdesk/plugin/server",
    "@jagentdesk/plugin/server/provider",
    "@jagentdesk/plugin/server/acp",
    "@jagentdesk/plugin/client/host",
    "@jagentdesk/plugin/react-native",
    "@jagentdesk/plugin/ui",
    "@jagentdesk/plugin/host",
    // Upstream also rejects the retired `@paseo/plugin` scope; the fork rewrites it to the
    // valid `@jagentdesk/plugin` root at install time, so there is no fork equivalent here.
  ])("rejects %s in the client loader", (specifier) => {
    expect(() =>
      evaluatePluginClientBundle(
        "example",
        `(function(require) { require("${specifier}"); return {}; })`,
      ),
    ).toThrow("not available in plugin client code");
  });

  it("resolves shared RPC helpers from @jagentdesk/plugin", () => {
    const plugin = evaluatePluginClientBundle(
      "example",
      `(function(require) {
        const { defineRpc, defineAttachmentSource } = require("@jagentdesk/plugin");
        const search = defineRpc({ name: "issues.search", input: {}, output: {} });
        const module = { exports: {} };
        module.exports.default = function(plugin) {
          plugin.addAttachmentSource(defineAttachmentSource({
            id: "issues",
            title: "Issue",
            icon: "CircleDot",
            pickerTitle: "Attach issue",
            searchPlaceholder: "Search",
            search,
          }));
          return function() {};
        };
        return module.exports;
      })`,
    );

    expect(plugin.attachmentSources.map((source) => source.search.name)).toEqual(["issues.search"]);
  });

  it("rejects modules that are not part of the client runtime", () => {
    expect(() =>
      evaluatePluginClientBundle(
        "example",
        `(function(require) {
          require("fs");
          const module = { exports: {} };
          module.exports.default = function() { return function() {}; };
          return module.exports;
        })`,
      ),
    ).toThrow('Module "fs" is not available in plugin client code');
  });

  it("does not publish partial contributions when setup fails", () => {
    expect(() =>
      evaluatePluginClientBundle(
        "example",
        `(function() { return { default: function(plugin) {
          plugin.addSurface("main", function() { return null; });
          throw new Error("setup exploded");
        } }; })`,
      ),
    ).toThrow("setup exploded");
  });

  it("omits PushNotificationIOS, default, and non-enumerable getters while keeping other exports lazy", () => {
    let platformReads = 0;
    let pushReads = 0;
    let nativeModulesReads = 0;
    let asyncStorageReads = 0;
    const raw = {
      get Platform() {
        platformReads += 1;
        return { OS: "ios" };
      },
      get PushNotificationIOS() {
        pushReads += 1;
        throw new Error("`new NativeEventEmitter()` requires a non-null argument.");
      },
      get NativeModules() {
        nativeModulesReads += 1;
        return { CustomModule: true };
      },
    };
    const interopNamespace = Object.defineProperties(
      {},
      {
        Platform: Object.getOwnPropertyDescriptor(raw, "Platform")!,
        PushNotificationIOS: Object.getOwnPropertyDescriptor(raw, "PushNotificationIOS")!,
        NativeModules: Object.getOwnPropertyDescriptor(raw, "NativeModules")!,
        AsyncStorage: {
          configurable: true,
          enumerable: false,
          get() {
            asyncStorageReads += 1;
            throw new Error("AsyncStorage has been removed from react-native core.");
          },
        },
        default: { enumerable: true, value: raw },
      },
    );

    const safe = createPluginReactNativeRuntime(interopNamespace);

    expect(platformReads).toBe(0);
    expect(pushReads).toBe(0);
    expect(nativeModulesReads).toBe(0);
    expect(asyncStorageReads).toBe(0);
    expect(Object.getOwnPropertyNames(safe)).toEqual(["Platform", "NativeModules"]);
    expect("PushNotificationIOS" in safe).toBe(false);
    expect("AsyncStorage" in safe).toBe(false);
    expect("default" in safe).toBe(false);
    expect(Object.assign({}, safe)).toEqual({
      Platform: { OS: "ios" },
      NativeModules: { CustomModule: true },
    });
    expect(platformReads).toBe(1);
    expect(nativeModulesReads).toBe(1);
    expect(pushReads).toBe(0);
    expect(asyncStorageReads).toBe(0);
  });

  it("wires require('react-native') to the filtered runtime instead of the raw namespace", () => {
    let exposed: Record<string, unknown> | undefined;
    const plugin = evaluatePluginClientBundle(
      "rn-safe",
      `(function(require) {
        const rn = require("react-native");
        return {
          default: function(plugin) {
            plugin.addSurface("probe", function() { return null; });
            globalThis.__testPluginRn = rn;
            return function() {};
          },
        };
      })`,
    );
    exposed = (globalThis as Record<string, unknown>).__testPluginRn as
      | Record<string, unknown>
      | undefined;
    delete (globalThis as Record<string, unknown>).__testPluginRn;

    expect(plugin.id).toBe("rn-safe");
    expect(exposed).toBeDefined();
    expect(exposed).not.toBe(ReactNative);
    const expectedKeys = Object.keys(ReactNative)
      .filter((key) => !OMITTED_REACT_NATIVE_EXPORTS.has(key))
      .sort();
    expect(Object.getOwnPropertyNames(exposed!).sort()).toEqual(expectedKeys);
    expect("PushNotificationIOS" in exposed!).toBe(false);
    expect("default" in exposed!).toBe(false);
    expect(exposed!.Platform).toBe(ReactNative.Platform);
    expect(exposed!.NativeModules).toBe(ReactNative.NativeModules);
  });

  it("excludes PushNotificationIOS and checks enumerable react-native/index.js getters for invariant throws", () => {
    const require = createRequire(import.meta.url);
    const rnIndexPath = require.resolve("react-native/index.js");
    const rnIndexSource = readFileSync(rnIndexPath, "utf8");
    const getterBodies = new Map<string, string>();
    const getterPattern = /get\s+([A-Za-z0-9_$]+)\s*\(\)\s*\{([\s\S]*?)\n\s*\},/g;
    for (const match of rnIndexSource.matchAll(getterPattern)) {
      getterBodies.set(match[1]!, match[2]!);
    }
    expect(getterBodies.size).toBeGreaterThan(0);
    expect(getterBodies.has("PushNotificationIOS")).toBe(true);
    expect(OMITTED_REACT_NATIVE_EXPORTS.has("PushNotificationIOS")).toBe(true);

    for (const [name, body] of getterBodies) {
      if (OMITTED_REACT_NATIVE_EXPORTS.has(name)) continue;
      expect(body, `throwing enumerable getter ${name} in react-native/index.js`).not.toContain(
        "invariant(",
      );
    }
  });
});

it("binds imported getters to each originating installation across delayed callbacks", async () => {
  const calls: string[] = [];
  const hostRuntime = (installation: string): PluginClientRuntime => ({
    ...runtime,
    hosts: {
      getSnapshot: () => [],
      subscribe: () => () => {},
      getJAgentDeskClient(serverId) {
        calls.push(`${installation}/${serverId}`);
        return runtime.jagentdesk;
      },
    },
  });
  const source = bundle(`
    const { getJAgentDeskClient } = require("@jagentdesk/plugin/client");
    getJAgentDeskClient("entry-host");
    plugin.addCommandCenterItem({
      id: "read", title: "Read", icon: "Server", context: "global",
      onSelect: async () => { await Promise.resolve(); getJAgentDeskClient("target-host"); },
    });
  `);
  const first = runPluginClientBundle(
    { serverId: "first", pluginId: "same-id" },
    source,
    hostRuntime("first"),
  );
  const second = runPluginClientBundle(
    { serverId: "second", pluginId: "same-id" },
    source,
    hostRuntime("second"),
  );
  // Both callbacks run after the second bundle has evaluated.
  await selectItems(first)[0].onSelect({} as never);
  await selectItems(second)[0].onSelect({} as never);
  expect(calls).toEqual([
    "first/entry-host",
    "second/entry-host",
    "first/target-host",
    "second/target-host",
  ]);
  await first.cleanup();
  await second.cleanup();
});

it("keeps onNotificationOpen handlers callable", async () => {
  const plugin = evaluatePluginClientBundle(
    "notification-open",
    `(function() {
      return {
        default: function(plugin) {
          plugin.onNotificationOpen(function handleOpen(context) {
            globalThis.__notificationOpenId = context.event.notificationId;
          });
          return function() {};
        },
      };
    })`,
  );

  expect(plugin.notificationOpenHandlers).toHaveLength(1);
  const [handler] = plugin.notificationOpenHandlers;
  expect(typeof handler).toBe("function");
  await handler!({
    event: { type: "opened", notificationId: "n-1", data: undefined },
  } as Parameters<NonNullable<typeof handler>>[0]);
  expect(Reflect.get(globalThis, "__notificationOpenId")).toBe("n-1");
  Reflect.deleteProperty(globalThis, "__notificationOpenId");
});

describe("actions and keybindings", () => {
  const OPEN = `plugin.addAction({ id: "open", title: "Open Inbox", icon: "Inbox", context: "global", run() {} })`;

  it("collects actions and keybindings, the first binding taking the action's id", () => {
    const plugin = evaluatePluginClientBundle(
      "inbox",
      bundle(`
        ${OPEN};
        plugin.addAction({ id: "decision.next", title: "Next decision", context: "global" });
        plugin.addKeybinding({ action: "open", combo: "Mod+Shift+I" });
        plugin.addKeybinding({ action: "open", combo: "Mod+Shift+O", id: "open.alternate" });
        plugin.addKeybinding({ action: "decision.next", combo: "J", when: { scope: "list" } });
      `),
    );

    expect(plugin.actions.map((action) => [action.id, action.context])).toEqual([
      ["open", "global"],
      ["decision.next", "global"],
    ]);
    expect(plugin.keybindings).toEqual([
      { id: "open", action: "open", combo: "Mod+Shift+I" },
      { id: "open.alternate", action: "open", combo: "Mod+Shift+O" },
      { id: "decision.next", action: "decision.next", combo: "J", scope: "list" },
    ]);
  });

  it("refuses a keybinding the user could never keep", () => {
    const cases: Array<[string, string]> = [
      [`plugin.addKeybinding({ action: "missing", combo: "J" })`, 'Unknown action "missing"'],
      [
        `${OPEN}; plugin.addKeybinding({ action: "open", combo: "J" }); plugin.addKeybinding({ action: "open", combo: "K" })`,
        "needs its own id",
      ],
      [`${OPEN}; plugin.addKeybinding({ action: "open", combo: "Mod+Nope" })`, "Invalid combo"],
      [
        `${OPEN}; plugin.addKeybinding({ action: "open", combo: "J", when: { editable: false } })`,
        "Keybinding open: when supports only scope",
      ],
      [
        `${OPEN}; plugin.addKeybinding({ action: "open", combo: "J", when: { scope: "Bad Scope" } })`,
        "Invalid",
      ],
    ];
    for (const [body, message] of cases) {
      expect(() => evaluatePluginClientBundle("inbox", bundle(body))).toThrow(message);
    }
  });

  it("refuses an invalid or duplicate action", () => {
    expect(() => evaluatePluginClientBundle("inbox", bundle(`${OPEN}; ${OPEN}`))).toThrow(
      "Duplicate action: open",
    );
    expect(() =>
      evaluatePluginClientBundle(
        "inbox",
        bundle(`plugin.addAction({ id: "Open/Now", title: "Open", context: "global" })`),
      ),
    ).toThrow("Invalid action id");
    expect(() =>
      evaluatePluginClientBundle(
        "inbox",
        bundle(`plugin.addAction({ id: "open", title: "Open", context: "screen" })`),
      ),
    ).toThrow("Action open has invalid context");
  });

  it("frees an action's and a keybinding's id on removal", () => {
    const plugin = evaluatePluginClientBundle(
      "inbox",
      bundle(`
        const removeAction = plugin.addAction({ id: "open", title: "Open", context: "global" });
        const removeBinding = plugin.addKeybinding({ action: "open", combo: "J" });
        removeBinding();
        removeAction();
        ${OPEN};
        plugin.addKeybinding({ action: "open", combo: "K" });
      `),
    );
    expect(plugin.keybindings).toEqual([{ id: "open", action: "open", combo: "K" }]);
  });

  it("adds a Command Center item that runs an action", () => {
    const plugin = evaluatePluginClientBundle(
      "inbox",
      bundle(
        `${OPEN}; plugin.addCommandCenterItem({ id: "open-inbox", action: "open", keywords: [" decisions "] })`,
      ),
    );
    expect(plugin.commandCenterItems).toEqual([
      { id: "open-inbox", action: "open", keywords: ["decisions"] },
    ]);

    expect(() =>
      evaluatePluginClientBundle(
        "inbox",
        bundle(`plugin.addCommandCenterItem({ id: "open-inbox", action: "missing" })`),
      ),
    ).toThrow('Unknown action "missing"');
    expect(() =>
      evaluatePluginClientBundle(
        "inbox",
        bundle(
          `${OPEN}; plugin.addCommandCenterItem({ id: "open-inbox", action: "open", context: "global", onSelect() {} })`,
        ),
      ),
    ).toThrow("Command Center item open-inbox runs an action");
  });

  it("refuses a handler or badge for an action the plugin did not add", () => {
    expect(() =>
      evaluatePluginClientBundle(
        "inbox",
        bundle(`require("@jagentdesk/plugin/client").useActionHandler("missing", () => {})`),
      ),
    ).toThrow('Unknown action "missing"');
    expect(() =>
      evaluatePluginClientBundle(
        "inbox",
        bundle(`require("@jagentdesk/plugin/client/ui").Shortcut({ action: "missing" })`),
      ),
    ).toThrow('Unknown action "missing"');
  });
});
