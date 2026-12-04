import type { ReactNode } from "react";
import { SidebarBotsSection } from "@/bots/sidebar-section";
import { BuiltinPluginGate } from "@/plugins/builtin/gate";
import { BuiltinLeftPanel } from "@/plugins/builtin/surfaces";
import { PluginSidebarPanel } from "@/plugins/sidebar-screen-items";

/** Sections whose route owns the sidebar's drill-in panel instead of the destination links. */
export type SectionRoute =
  | { section: "plugin"; serverId: string; pluginId: string }
  | { section: "servers" | "jira" | "bots"; serverId: string };

export function resolveSectionRoute(pathname: string): SectionRoute | null {
  const plugin = /^\/h\/([^/]+)\/plugin\/([^/]+)/.exec(pathname);
  if (plugin)
    return {
      section: "plugin",
      serverId: decodeURIComponent(plugin[1]),
      pluginId: decodeURIComponent(plugin[2]),
    };
  const match = pathname.match(/\/h\/([^/]+)\/(servers|jira|bots)(?:$|[/?])/);
  const section = match?.[2];
  if (!match?.[1] || (section !== "servers" && section !== "bots")) return null;
  return { section, serverId: decodeURIComponent(match[1]) };
}

const noop = () => {};

function BotsPanel({ serverId }: { serverId: string }) {
  return <SidebarBotsSection serverId={serverId} onNavigate={noop} />;
}

/**
 * Pick the drill-in body for a route: the section's own panel when the route owns one, otherwise
 * `fallback`. Returned as an element and rendered directly (not passed as a prop) so callers avoid
 * a nested ternary without tripping the prop-identity perf rules.
 */
export function resolveSidebarNavBody(
  builtinPanelRoute: { serverId: string; segment: string } | null,
  fallback: ReactNode,
  sectionRoute: SectionRoute | null = null,
): ReactNode {
  if (sectionRoute?.section === "bots")
    return (
      <BuiltinPluginGate serverId={sectionRoute.serverId} id="bots">
        <BotsPanel serverId={sectionRoute.serverId} />
      </BuiltinPluginGate>
    );
  if (sectionRoute?.section === "plugin")
    return <PluginSidebarPanel serverId={sectionRoute.serverId} pluginId={sectionRoute.pluginId} />;
  // A section that owns the left column (spec 25.13.1 Servers, 29.3 Jira).
  if (sectionRoute?.section === "servers")
    return <BuiltinLeftPanel serverId={sectionRoute.serverId} segment="servers" />;
  if (sectionRoute?.section === "jira")
    return <BuiltinLeftPanel serverId={sectionRoute.serverId} segment="jira" />;
  if (builtinPanelRoute) {
    return (
      <BuiltinLeftPanel serverId={builtinPanelRoute.serverId} segment={builtinPanelRoute.segment} />
    );
  }
  return fallback;
}
