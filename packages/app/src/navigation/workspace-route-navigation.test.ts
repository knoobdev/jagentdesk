import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NavigationContainerRefWithCurrent } from "expo-router/react-navigation";
import {
  getFocusedWorkspaceSelection,
  navigateToHostWorkspaceRoute,
  openHostRoute,
  registerWorkspaceRouteNavigationRef,
} from "./workspace-route-navigation";

function createNavigationRef(
  rootState: unknown,
  options: { ready?: boolean; currentRoute?: { name: string; params?: object } } = {},
) {
  const dispatch = vi.fn();
  const navigationRef = {
    current: {
      isReady: () => options.ready ?? true,
      getRootState: () => rootState,
      getCurrentRoute: () => options.currentRoute,
      dispatch,
    },
  } as unknown as NavigationContainerRefWithCurrent<ReactNavigation.RootParamList>;

  return { navigationRef, dispatch };
}

describe("navigateToHostWorkspaceRoute", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    registerWorkspaceRouteNavigationRef({
      current: null,
    } as unknown as NavigationContainerRefWithCurrent<ReactNavigation.RootParamList>)();
  });

  it("falls back to route navigation when no host route is mounted yet", () => {
    const { navigationRef, dispatch } = createNavigationRef({
      key: "root-stack",
      routeNames: ["index", "settings/[section]", "h/[serverId]"],
      routes: [{ key: "settings-general", name: "settings/[section]" }],
    });
    registerWorkspaceRouteNavigationRef(navigationRef);
    const dismissTo = vi.fn();

    navigateToHostWorkspaceRoute("/h/server-1/workspace/workspace-a", { dismissTo });

    expect(dispatch).not.toHaveBeenCalled();
    expect(dismissTo).toHaveBeenCalledWith("/h/server-1/workspace/workspace-a");
  });

  it("pops to the mounted host route and targets the requested workspace", () => {
    const { navigationRef, dispatch } = createNavigationRef({
      key: "root-stack",
      routeNames: ["index", "settings/[section]", "h/[serverId]"],
      routes: [
        {
          key: "host-server-1",
          name: "h/[serverId]",
          params: { serverId: "server-1" },
        },
        { key: "settings-general", name: "settings/[section]" },
      ],
    });
    registerWorkspaceRouteNavigationRef(navigationRef);
    const dismissTo = vi.fn();

    navigateToHostWorkspaceRoute("/h/server-1/workspace/workspace-a", { dismissTo });

    expect(dismissTo).not.toHaveBeenCalled();
    expect(dispatch).toHaveBeenCalledWith({
      type: "POP_TO",
      target: "root-stack",
      payload: {
        name: "h/[serverId]",
        params: {
          serverId: "server-1",
          screen: "workspace/[workspaceId]/index",
          params: {
            serverId: "server-1",
            workspaceId: "workspace-a",
          },
          pop: true,
        },
      },
    });
  });

  it("preserves a workspace open intent in the POP_TO target", () => {
    const { navigationRef, dispatch } = createNavigationRef({
      key: "root-stack",
      routes: [{ key: "host-server-1", name: "h/[serverId]" }],
    });
    registerWorkspaceRouteNavigationRef(navigationRef);

    navigateToHostWorkspaceRoute("/h/server-1/workspace/workspace-a?open=agent%3Aagent-1");

    expect(dispatch).toHaveBeenCalledWith({
      type: "POP_TO",
      target: "root-stack",
      payload: {
        name: "h/[serverId]",
        params: {
          serverId: "server-1",
          screen: "workspace/[workspaceId]/index",
          params: {
            serverId: "server-1",
            workspaceId: "workspace-a",
            open: "agent:agent-1",
          },
          pop: true,
        },
      },
    });
  });
});

describe("getFocusedWorkspaceSelection", () => {
  function focus(currentRoute?: { name: string; params?: object }) {
    registerWorkspaceRouteNavigationRef(createNavigationRef({}, { currentRoute }).navigationRef);
  }

  it("returns the workspace on screen", () => {
    focus({
      name: "workspace/[workspaceId]/index",
      params: { serverId: "server-1", workspaceId: "workspace-a" },
    });

    expect(getFocusedWorkspaceSelection()).toEqual({
      serverId: "server-1",
      workspaceId: "workspace-a",
    });
  });

  it("returns null when a non-workspace screen is focused", () => {
    focus({ name: "settings/[section]", params: { section: "general" } });

    expect(getFocusedWorkspaceSelection()).toBeNull();
  });
});

describe("openHostRoute", () => {
  const HOST_A = { key: "host-a", name: "h/[serverId]", params: { serverId: "server-a" } };
  const SCHEDULES = { key: "schedules", name: "schedules" };

  function open(routes: object[], route: string, onThisHost?: "push" | "navigate") {
    const stack = { key: "root-stack", index: routes.length - 1, routes };
    const rootState = { key: "expo-root", index: 0, routes: [{ name: "__root", state: stack }] };
    registerWorkspaceRouteNavigationRef(createNavigationRef(rootState).navigationRef);
    const calls: string[] = [];
    openHostRoute(route, onThisHost, {
      push: (href) => calls.push(`push ${String(href)}`),
      navigate: (href) => calls.push(`navigate ${String(href)}`),
      dismissTo: (href) => calls.push(`dismissTo ${String(href)}`),
    });
    return calls;
  }

  it("goes back to the host screen under Settings or Schedules instead of adding one", () => {
    expect(open([HOST_A, SCHEDULES], "/h/server-a/docker")).toEqual([
      "dismissTo /h/server-a/docker",
    ]);
  });

  it("reuses the host screen when the page belongs to another host", () => {
    expect(open([HOST_A], "/h/server-b/docker", "navigate")).toEqual([
      "dismissTo /h/server-b/docker",
    ]);
  });

  it("stacks or updates the page inside the host already shown", () => {
    expect(open([SCHEDULES, HOST_A], "/h/server-a/bots?botId=b1")).toEqual([
      "push /h/server-a/bots?botId=b1",
    ]);
    expect(open([HOST_A], "/h/server-a/docker", "navigate")).toEqual([
      "navigate /h/server-a/docker",
    ]);
  });

  it("pushes the first host screen, and any page outside a host", () => {
    expect(open([SCHEDULES], "/h/server-a/docker")).toEqual(["push /h/server-a/docker"]);
    expect(open([HOST_A], "/schedules")).toEqual(["push /schedules"]);
  });
});
