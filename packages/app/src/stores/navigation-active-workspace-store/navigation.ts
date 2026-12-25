import { type Agent, type WorkspaceDescriptor } from "@/stores/session-store";
import {
  buildHostWorkspaceRoute,
  buildHostWorkspaceOpenRoute,
  decodeWorkspaceIdFromPathSegment,
  parseHostWorkspaceRouteFromPathname,
} from "@/utils/host-routes";
import { resolveWorkspaceMapKeyByIdentity } from "@/utils/workspace-identity";
import { type ActiveWorkspaceSelection } from "@/stores/last-workspace-selection";
import { type WorkspaceTabTarget } from "@/workspace-tabs/model";
import { prepareWorkspaceTab, type PrepareWorkspaceTabDeps } from "@/utils/prepare-workspace-tab";
import type { OpenWorkspaceTabInput } from "@/stores/workspace-layout-store";

export interface RouteSelectionInput {
  pathname: string;
  params: {
    serverId?: string | string[];
    workspaceId?: string | string[];
  };
}

export interface NavigateToWorkspaceInput {
  surface?: "workspace" | "sidebar";
  serverId: string;
  workspaceId: string;
  target?: WorkspaceTabTarget;
  pin?: boolean;
  openIntent?: string;
  asTab?: boolean;
}

export interface NavigateToWorkspaceDeps extends PrepareWorkspaceTabDeps {
  getSessionWorkspaces: (serverId: string) => Map<string, WorkspaceDescriptor> | null | undefined;
  getSessionAgents: (serverId: string) => Iterable<Agent>;
  isWorkspaceLayoutHydrated: () => boolean;
  deferOpenTab: (input: OpenWorkspaceTabInput) => null;
  rememberLastWorkspace: (selection: ActiveWorkspaceSelection) => void;
  navigateToRoute: (route: string) => void;
  revealWorkspace: (workspaceKey: string) => void;
}

export interface NavigateToLastWorkspaceDeps extends NavigateToWorkspaceDeps {
  getLastWorkspaceSelection: () => ActiveWorkspaceSelection | null;
}

function getParamValue(value: string | string[] | undefined): string {
  if (typeof value === "string") {
    return value.trim();
  }
  if (Array.isArray(value)) {
    const firstValue = value[0];
    return typeof firstValue === "string" ? firstValue.trim() : "";
  }
  return "";
}

function parseWorkspaceSelectionFromRouteParams(params: {
  serverId?: string | string[];
  workspaceId?: string | string[];
}): ActiveWorkspaceSelection | null {
  const serverId = getParamValue(params.serverId);
  const workspaceValue = getParamValue(params.workspaceId);
  const workspaceId = workspaceValue ? decodeWorkspaceIdFromPathSegment(workspaceValue) : null;
  if (!serverId || !workspaceId) {
    return null;
  }
  return { serverId, workspaceId };
}

export function parseActiveWorkspaceSelection(
  input: RouteSelectionInput,
): ActiveWorkspaceSelection | null {
  const routeSelection = parseHostWorkspaceRouteFromPathname(input.pathname);
  if (routeSelection) {
    return routeSelection;
  }

  if (input.pathname !== "/" && input.pathname !== "") {
    return null;
  }

  return parseWorkspaceSelectionFromRouteParams(input.params);
}

export function navigateToWorkspace(
  input: NavigateToWorkspaceInput,
  deps: NavigateToWorkspaceDeps,
): string {
  const workspaces = deps.getSessionWorkspaces(input.serverId);
  const resolvedWorkspaceId = resolveWorkspaceMapKeyByIdentity({
    workspaces,
    workspaceId: input.workspaceId,
  });
  if (input.target) {
    if (!resolvedWorkspaceId || !deps.isWorkspaceLayoutHydrated()) {
      deps.deferOpenTab({
        workspaceKey: `${input.serverId}:${input.workspaceId}`,
        target: input.target,
        intent: "reveal",
        pin: input.pin,
      });
    } else {
      prepareWorkspaceTab({ ...input, target: input.target }, deps);
    }
  } else {
    deps.revealWorkspace(`${input.serverId}:${resolvedWorkspaceId ?? input.workspaceId}`);
  }

  const route = input.openIntent
    ? buildHostWorkspaceOpenRoute(input.serverId, input.workspaceId, input.openIntent)
    : buildHostWorkspaceRoute(input.serverId, input.workspaceId);
  deps.rememberLastWorkspace({ serverId: input.serverId, workspaceId: input.workspaceId });
  deps.navigateToRoute(route);
  return route;
}

/**
 * Where switching to a host lands: the workspace visited last there, newest first in `visits`.
 * Null when none is known. One the host has not listed yet still counts: only a host that did
 * list its workspaces can say one is gone.
 */
export function findLastWorkspaceOnHost(input: {
  serverId: string;
  visits: readonly ActiveWorkspaceSelection[];
  workspaces: Map<string, WorkspaceDescriptor> | null | undefined;
  hasHydratedWorkspaces: boolean;
}): ActiveWorkspaceSelection | null {
  const { serverId, workspaces, hasHydratedWorkspaces } = input;
  return (
    input.visits.find(
      (visit) =>
        visit.serverId === serverId &&
        (!hasHydratedWorkspaces ||
          resolveWorkspaceMapKeyByIdentity({ workspaces, workspaceId: visit.workspaceId }) !==
            null),
    ) ?? null
  );
}

export function navigateToLastWorkspace(deps: NavigateToLastWorkspaceDeps): boolean {
  const selection = deps.getLastWorkspaceSelection();
  if (!selection) {
    return false;
  }
  navigateToWorkspace(selection, deps);
  return true;
}
