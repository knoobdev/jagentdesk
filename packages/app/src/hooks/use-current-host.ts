import { useHosts } from "@/runtime/host-runtime";
import { useLastWorkspaceSelection } from "@/stores/navigation-active-workspace-store";
import { useSidebarViewStore } from "@/stores/sidebar-view-store";

/**
 * The host the user is on, for pages that belong to none (Home, History, Schedules, ...): the one
 * chosen or visited last, while the app still knows it.
 */
export function useCurrentHostId(): string | null {
  const hosts = useHosts();
  const currentHost = useSidebarViewStore((state) => state.currentHost);
  return hosts.some((host) => host.serverId === currentHost) ? currentHost : null;
}

/** The host a route shows: its own when it has one, else the host the user is on. */
export function useShownHostId(pathname: string): string {
  const hosts = useHosts();
  const currentHost = useCurrentHostId();
  const routeServerId = /^\/h\/([^/]+)/.exec(pathname)?.[1];
  if (routeServerId) return decodeURIComponent(routeServerId);
  return currentHost ?? hosts[0]?.serverId ?? "";
}

/**
 * The host a new agent starts on when no workspace is open. Null leaves it to the New agent page,
 * which carries on from the last workspace: right unless the user has since moved to another host.
 */
export function useNewAgentHostId(): string | null {
  const currentHost = useCurrentHostId();
  const lastServerId = useLastWorkspaceSelection()?.serverId ?? null;
  return currentHost === lastServerId ? null : currentHost;
}
