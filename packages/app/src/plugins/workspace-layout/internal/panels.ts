/** Between a plugin's `panelId` and params and the targets the workspace holds. */
import type {
  PluginPanelLocation,
  PluginPanelTarget,
  PluginPanelTargetParams,
} from "@jagentdesk/plugin/client";
import { z } from "zod";
import { panelSupportsHost } from "@/panels/panel-manifest";
import { getPluginPanelLocations } from "@/plugins/workspace-panels/locations";
import { normalizeWorkspaceTabTarget } from "@/workspace-tabs/identity";
import type { PluginWorkspaceTabTarget, WorkspaceTabTarget } from "@/workspace-tabs/model";
import { pluginRegistry } from "../../registry";

const JAGENTDESK_NAMESPACE = "jagentdesk";
const workspacePanelParams = z.strictObject({});
const agentPanelParams = z.strictObject({ agentId: z.string().trim().min(1) });
const lineNumber = z.number().int().positive();
const NO_PARAMS: PluginPanelTargetParams = {};

export interface ResolvedPanel {
  /** Always qualified. */
  panelId: string;
  target: WorkspaceTabTarget;
}

/**
 * JAgentDesk's own panels a plugin can open, by public id. Ids and param names are a published
 * contract: add optional params, never rename, narrow or require one.
 */
const PUBLIC_PANELS: Record<
  string,
  {
    kind: WorkspaceTabTarget["kind"];
    fromParams(params: PluginPanelTargetParams): WorkspaceTabTarget | null;
    toParams(target: WorkspaceTabTarget): PluginPanelTargetParams;
  }
> = {
  agent: {
    kind: "agent",
    fromParams: (params) => {
      const parsed = z.strictObject({ agentId: z.string().min(1) }).safeParse(params);
      return parsed.success ? { kind: "agent", agentId: parsed.data.agentId } : null;
    },
    toParams: (target) => (target.kind === "agent" ? { agentId: target.agentId } : NO_PARAMS),
  },
  subagent: {
    kind: "provider_subagent",
    fromParams: (params) => {
      const parsed = z
        .strictObject({ parentAgentId: z.string().min(1), subagentId: z.string().min(1) })
        .safeParse(params);
      return parsed.success ? { kind: "provider_subagent", ...parsed.data } : null;
    },
    toParams: (target) =>
      target.kind === "provider_subagent"
        ? { parentAgentId: target.parentAgentId, subagentId: target.subagentId }
        : NO_PARAMS,
  },
  terminal: {
    kind: "terminal",
    fromParams: (params) => {
      const parsed = z.strictObject({ terminalId: z.string().min(1) }).safeParse(params);
      return parsed.success ? { kind: "terminal", terminalId: parsed.data.terminalId } : null;
    },
    toParams: (target) =>
      target.kind === "terminal" ? { terminalId: target.terminalId } : NO_PARAMS,
  },
  browser: {
    kind: "browser",
    fromParams: (params) => {
      const parsed = z.strictObject({ browserId: z.string().min(1) }).safeParse(params);
      return parsed.success ? { kind: "browser", browserId: parsed.data.browserId } : null;
    },
    toParams: (target) => (target.kind === "browser" ? { browserId: target.browserId } : NO_PARAMS),
  },
  file: {
    kind: "file",
    fromParams: (params) => {
      const parsed = z
        .strictObject({
          path: z.string().min(1),
          lineStart: lineNumber.optional(),
          lineEnd: lineNumber.optional(),
        })
        .refine(
          ({ lineStart, lineEnd }) =>
            lineEnd === undefined || (lineStart !== undefined && lineEnd >= lineStart),
        )
        .safeParse(params);
      return parsed.success ? { kind: "file", ...parsed.data } : null;
    },
    toParams: (target) =>
      target.kind === "file"
        ? {
            path: target.path,
            ...(target.lineStart !== undefined ? { lineStart: target.lineStart } : {}),
            ...(target.lineEnd !== undefined ? { lineEnd: target.lineEnd } : {}),
          }
        : NO_PARAMS,
  },
  files: {
    kind: "files",
    fromParams: (params) =>
      workspacePanelParams.safeParse(params).success ? { kind: "files" } : null,
    toParams: () => ({}),
  },
  changes: {
    kind: "changes_tree",
    fromParams: (params) =>
      workspacePanelParams.safeParse(params).success ? { kind: "changes_tree" } : null,
    toParams: () => ({}),
  },
  "pull-request": {
    kind: "pull_request",
    fromParams: (params) =>
      workspacePanelParams.safeParse(params).success ? { kind: "pull_request" } : null,
    toParams: () => ({}),
  },
};

const PUBLIC_ID_BY_KIND = new Map(
  Object.entries(PUBLIC_PANELS).map(([id, panel]) => [panel.kind, id] as const),
);

/** Throws for a panel that is not registered and for params the panel does not accept. */
export function resolvePanel(
  caller: { serverId: string; pluginId: string },
  input: PluginPanelTarget,
): ResolvedPanel {
  const panelId = input.panelId.includes("/")
    ? input.panelId
    : `${caller.pluginId}/${input.panelId}`;
  const separator = panelId.indexOf("/");
  const namespace = panelId.slice(0, separator);
  const localId = panelId.slice(separator + 1);
  const params = input.params ?? {};
  if (namespace === JAGENTDESK_NAMESPACE) {
    const panel = PUBLIC_PANELS[localId];
    if (!panel) throw notRegistered(panelId);
    const target = panel.fromParams(params);
    const normalized = target ? normalizeWorkspaceTabTarget(target) : null;
    if (!normalized) throw rejectedParams(panelId);
    return { panelId, target: normalized };
  }
  return {
    panelId,
    target: resolvePluginPanel(
      { serverId: caller.serverId, pluginId: namespace, panelId: localId },
      params,
    ),
  };
}

export function describePanel(target: WorkspaceTabTarget): {
  panelId: string;
  params: PluginPanelTargetParams;
} {
  if (target.kind === "plugin") {
    return {
      panelId: `${target.pluginId}/${target.panelId}`,
      params: target.context === "agent" ? { agentId: target.agentId } : {},
    };
  }
  const publicId = PUBLIC_ID_BY_KIND.get(target.kind);
  if (publicId) {
    return {
      panelId: `${JAGENTDESK_NAMESPACE}/${publicId}`,
      params: PUBLIC_PANELS[publicId]!.toParams(target),
    };
  }
  // Panels plugins cannot open still read back under their kind.
  return { panelId: `${JAGENTDESK_NAMESPACE}/${target.kind.replace(/_/g, "-")}`, params: {} };
}

export function panelLocations(
  serverId: string,
  target: WorkspaceTabTarget,
): PluginPanelLocation[] {
  if (target.kind === "plugin") {
    const panel = findPluginPanel(serverId, target.pluginId, target.panelId);
    return panel ? [...getPluginPanelLocations(panel)] : [];
  }
  const locations: PluginPanelLocation[] = [];
  if (panelSupportsHost(target.kind, "main")) locations.push("workspace");
  if (panelSupportsHost(target.kind, "explorer")) locations.push("explorer");
  return locations;
}

export function findPluginPanel(serverId: string, pluginId: string, panelId: string) {
  return pluginRegistry
    .getSnapshot()
    .find((plugin) => plugin.serverId === serverId && plugin.id === pluginId)
    ?.workspacePanels.find((candidate) => candidate.id === panelId);
}

function resolvePluginPanel(
  reference: { serverId: string; pluginId: string; panelId: string },
  params: PluginPanelTargetParams,
): WorkspaceTabTarget {
  const { serverId, pluginId, panelId } = reference;
  const qualified = `${pluginId}/${panelId}`;
  const panel = findPluginPanel(serverId, pluginId, panelId);
  if (!panel) throw notRegistered(qualified);

  const base = { kind: "plugin", pluginId, panelId } as const;
  let target: PluginWorkspaceTabTarget;
  if (panel.context === "agent") {
    const parsed = agentPanelParams.safeParse(params);
    if (!parsed.success) throw rejectedParams(qualified);
    target = { ...base, context: "agent", agentId: parsed.data.agentId };
  } else {
    if (!workspacePanelParams.safeParse(params).success) throw rejectedParams(qualified);
    target = { ...base, context: "workspace" };
  }
  const normalized = normalizeWorkspaceTabTarget(target);
  if (!normalized) throw notRegistered(qualified);
  return normalized;
}

function notRegistered(panelId: string): Error {
  return new Error(`Panel "${panelId}" is not registered`);
}

function rejectedParams(panelId: string): Error {
  return new Error(`Panel "${panelId}" does not accept these params`);
}
