import type {
  NavigationAction,
  NavigationContainerRefWithCurrent,
} from "expo-router/react-navigation";
import { router, type Href } from "expo-router";
import {
  decodeWorkspaceIdFromPathSegment,
  encodeWorkspaceIdForPathSegment,
  getHostWorkspaceOpenParamFromPathname,
  parseHostWorkspaceRouteFromPathname,
  parseServerIdFromPathname,
} from "@/utils/host-routes";

const ROOT_HOST_ROUTE_NAME = "h/[serverId]";
const HOST_WORKSPACE_ROUTE_NAME = "workspace/[workspaceId]/index";

interface NavigateToHostWorkspaceRouteDeps {
  dismissTo(route: string): void;
}

const defaultNavigateToHostWorkspaceRouteDeps: NavigateToHostWorkspaceRouteDeps = {
  dismissTo: (route) => router.dismissTo(route as Href),
};

interface OpenHostRouteDeps {
  push(route: Href): void;
  navigate(route: Href): void;
  dismissTo(route: Href): void;
}

const defaultOpenHostRouteDeps: OpenHostRouteDeps = {
  push: (route) => router.push(route),
  navigate: (route) => router.navigate(route),
  dismissTo: (route) => router.dismissTo(route),
};

let rootNavigationRef: NavigationContainerRefWithCurrent<ReactNavigation.RootParamList> | null =
  null;

export function registerWorkspaceRouteNavigationRef(
  ref: NavigationContainerRefWithCurrent<ReactNavigation.RootParamList>,
): () => void {
  rootNavigationRef = ref;
  return () => {
    if (rootNavigationRef === ref) {
      rootNavigationRef = null;
    }
  };
}

/**
 * The workspace on screen right now, read from the focused route, or null on any other screen
 * (Settings, New workspace, ...). Unlike a component's last render, it stays correct for work that
 * finishes after the screen that started it is gone.
 */
export function getFocusedWorkspaceSelection(): { serverId: string; workspaceId: string } | null {
  // Typed routes narrow the container's route to `never`; this only reads name and params.
  const route = rootNavigationRef?.current?.getCurrentRoute() as
    | { name: string; params?: { serverId?: unknown; workspaceId?: unknown } }
    | undefined;
  if (route?.name !== HOST_WORKSPACE_ROUTE_NAME) {
    return null;
  }
  const params = route.params;
  if (typeof params?.serverId !== "string" || typeof params.workspaceId !== "string") {
    return null;
  }
  const workspaceId = decodeWorkspaceIdFromPathSegment(params.workspaceId);
  return workspaceId ? { serverId: params.serverId, workspaceId } : null;
}

interface MountedStack {
  key: string;
  index?: number;
  routes: readonly { name?: unknown; params?: unknown; state?: unknown }[];
}

/** The stack that holds the route; Expo Router wraps the app's own root stack in one more. */
function findStackWithMountedRouteName(state: unknown, routeName: string): MountedStack | null {
  if (!state || typeof state !== "object") {
    return null;
  }

  const candidate = state as { key?: unknown; index?: number; routes?: unknown };
  if (!Array.isArray(candidate.routes)) {
    return null;
  }

  const routes = candidate.routes.filter(
    (route): route is MountedStack["routes"][number] => !!route && typeof route === "object",
  );
  if (typeof candidate.key === "string" && routes.some((route) => route.name === routeName)) {
    return { key: candidate.key, index: candidate.index, routes };
  }

  for (const route of routes) {
    const child = findStackWithMountedRouteName(route.state, routeName);
    if (child) {
      return child;
    }
  }

  return null;
}

function dispatchHostWorkspacePopTo(route: string): boolean {
  const selection = parseHostWorkspaceRouteFromPathname(route);
  const navigation = rootNavigationRef?.current;
  if (!selection || !navigation?.isReady()) {
    return false;
  }

  const rootState = navigation.getRootState();
  const target = findStackWithMountedRouteName(rootState, ROOT_HOST_ROUTE_NAME)?.key;
  if (!target) {
    return false;
  }
  const open = getHostWorkspaceOpenParamFromPathname(route);

  const action: NavigationAction = {
    type: "POP_TO",
    target,
    payload: {
      name: ROOT_HOST_ROUTE_NAME,
      params: {
        serverId: selection.serverId,
        screen: HOST_WORKSPACE_ROUTE_NAME,
        params: {
          serverId: selection.serverId,
          workspaceId: encodeWorkspaceIdForPathSegment(selection.workspaceId),
          ...(open ? { open } : {}),
        },
        // React Navigation consumes this nested hint when resolving the host child screen.
        // The browser-route canonicalizer strips the resulting ?pop=true URL artifact.
        // Removing it lets repeated /new -> workspace hops append hidden deck entries.
        pop: true,
      },
    },
  };
  navigation.dispatch(action);
  return true;
}

export function navigateToHostWorkspaceRoute(
  route: string,
  deps: NavigateToHostWorkspaceRouteDeps = defaultNavigateToHostWorkspaceRouteDeps,
): void {
  if (dispatchHostWorkspacePopTo(route)) {
    return;
  }

  deps.dismissTo(route);
}

function routePathname(route: Href): string {
  return typeof route === "string" ? route : route.pathname;
}

/**
 * Opens one of a host's own pages (`/h/<serverId>/…`: Devices, Docker, Bots, …) or any other route.
 *
 * The root stack holds one host screen. Pushing a host page from a page beside it (Settings,
 * Schedules, …) would add a second host screen with a workspace of its own, one more every time
 * round, so this goes back to the one already there: the workspace under it stays warm.
 *
 * On the host already shown, "push" stacks the page, so Back returns to the one before it, and
 * "navigate" updates the page when it is the one on screen.
 */
export function openHostRoute(
  route: Href,
  onThisHost: "push" | "navigate" = "push",
  deps: OpenHostRouteDeps = defaultOpenHostRouteDeps,
): void {
  const serverId = parseServerIdFromPathname(routePathname(route));
  const navigation = rootNavigationRef?.current;
  const stack =
    serverId && navigation?.isReady()
      ? findStackWithMountedRouteName(navigation.getRootState(), ROOT_HOST_ROUTE_NAME)
      : null;
  const hostScreen = stack?.routes.findLast((entry) => entry.name === ROOT_HOST_ROUTE_NAME);
  const params = hostScreen?.params as { serverId?: unknown } | undefined;
  const isOnThisHost =
    stack?.routes[stack.index ?? 0] === hostScreen && params?.serverId === serverId;
  if (hostScreen && !isOnThisHost) deps.dismissTo(route);
  else deps[onThisHost](route);
}
