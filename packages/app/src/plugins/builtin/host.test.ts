import { Boxes } from "lucide-react-native";
import { z } from "zod";
import { expect, test } from "vitest";
import { BuiltinClientRegistry } from "./host";
import type { BuiltinDestination } from "./host";

test("all contribution kinds hide and restore together for the selected host", () => {
  const registry = new BuiltinClientRegistry();
  const host = registry.forPlugin("docker");
  const Component = () => null;
  const destination: BuiltinDestination = {
    id: "docker",
    title: "Docker",
    icon: Boxes,
    group: "Tools",
    route: (id) => `/h/${id}/docker`,
    routeSegment: "docker",
  };
  host.sidebarDestination(destination);
  host.mobileDrawerEntry(destination);
  host.leftPanel("docker", Component);
  host.screen("docker", Component);
  host.settingsSection("docker", Component);
  host.composerItem("docker", Component);
  host.timelineRenderer("docker", Component);
  const source = {
    id: "container",
    title: "Container",
    icon: "box",
    pickerTitle: "Containers",
    searchPlaceholder: "Search",
    search: { name: "docker.search", input: z.unknown(), output: z.unknown() },
  };
  host.attachmentSource(source, async () => ({ items: [] }));
  host.attachmentPill("jira_issue", Component);
  host.hostMount("binder", Component);
  const info = (docker: boolean) => ({
    serverId: "one",
    hostname: null,
    version: "0.9.59",
    features: { builtinPlugins: true, docker },
  });
  expect(registry.visible(info(false)).size).toBe(0);
  const entries = registry.visible(info(true)).get("docker")!;
  expect(entries.destinations).toEqual([destination]);
  expect(entries.mobileEntries).toEqual([destination]);
  expect(entries.panels.get("docker")).toBe(Component);
  expect(entries.screens.get("docker")).toBe(Component);
  expect(entries.settings.get("docker")).toBe(Component);
  expect(entries.composer.get("docker")).toBe(Component);
  expect(entries.timeline.get("docker")).toBe(Component);
  expect(entries.attachments[0]?.source).toBe(source);
  expect(entries.pills.get("jira_issue")).toBe(Component);
  expect(entries.mounts.get("binder")).toBe(Component);
  expect(registry.owner("docker")).toBe("docker");
  expect(registry.ownsLeftPanel("docker")).toBe(true);
  expect(registry.ownsAttachmentKind("jira_issue")).toBe(true);
  expect(registry.visible(info(false)).size).toBe(0);
  expect(registry.visible(info(true)).get("docker")).toBe(entries);
});

test("agent tracks, host settings pages and permission cards follow the host's plugin state", () => {
  const registry = new BuiltinClientRegistry();
  const host = registry.forPlugin("docker");
  const Component = () => null;
  const card = {
    match: (request: { metadata?: Record<string, unknown> }) =>
      request.metadata?.mine === true ? "matched" : null,
    Body: Component,
  };
  host.agentTrack("pill", Component);
  host.hostSettingsPage("mcp-servers", Component);
  host.permissionCard("card", card);
  const info = (docker: boolean) => ({
    serverId: "one",
    hostname: null,
    version: "0.9.59",
    features: { builtinPlugins: true, docker },
  });
  expect(registry.visible(info(false)).size).toBe(0);
  const entries = registry.visible(info(true)).get("docker")!;
  expect(entries.agentTracks.get("pill")).toBe(Component);
  expect(entries.hostSettingsPages.get("mcp-servers")).toBe(Component);
  expect(registry.hostSettingsPageOwner("mcp-servers")).toBe("docker");
  // A permission request only exists when its feature asked, so its card does not wait for state.
  expect(registry.permissionCards()).toHaveLength(1);
  expect(() => host.agentTrack("pill", Component)).toThrow("Duplicate built-in contribution");
});
