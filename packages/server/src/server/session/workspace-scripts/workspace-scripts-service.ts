import { type WorkspaceRuntimeStore } from "../../workspace-runtime-store/index.js";
import type pino from "pino";
import type {
  ScriptStatusUpdateMessage,
  SessionOutboundMessage,
  StartWorkspaceScriptRequest,
  WorkspaceDescriptorPayload,
  WorkspaceScriptPayload,
} from "../../messages.js";
import type { TerminalManager } from "../../../terminal/terminal-manager.js";
import type { ServiceProxySubsystem } from "../../service-proxy.js";
import type { WorkspaceScriptRuntimeStore } from "../../workspace-script-runtime-store.js";
import type { ScriptHealthState } from "../../script-health-monitor.js";
import type {
  PersistedProjectRecord,
  PersistedWorkspaceRecord,
  ProjectRegistry,
  WorkspaceRegistry,
} from "../../workspace-registry.js";
import type {
  SpawnWorkspaceScriptOptions,
  WorktreeScriptResult,
} from "../../worktree-bootstrap.js";
import {
  buildWorkspaceScriptPayloads,
  readJAgentDeskConfigForProjection,
} from "../../script-status-projection.js";
import { deriveProjectServiceSlug, deriveProjectSlug } from "../../workspace-git-metadata.js";
import {
  buildServiceTunnelExposureId,
  closeServiceTunnel,
  openServiceTunnel,
  toWorkspaceScriptTunnel,
  type TunnelManager,
} from "../../tunnels/index.js";
import type { JAgentDeskServicePortAllocation } from "@jagentdesk/protocol/jagentdesk-config-schema";

type WorkspaceScriptsPayload = WorkspaceDescriptorPayload["scripts"];

/**
 * The service-proxy-backed scripts a workspace exposes: build the scripts payload
 * snapshot, publish a script_status_update to every client, and start a script.
 *
 * The workspace descriptor builder, the script-status emission path, and the
 * start-script RPC all funnel through one assembly of buildWorkspaceScriptPayloads'
 * inputs and one "scripts available on this daemon?" guard, instead of duplicating
 * that assembly and guard across the session.
 */
export interface WorkspaceScriptsService {
  buildSnapshot(
    workspace: PersistedWorkspaceRecord,
    project?: PersistedProjectRecord | null,
  ): Promise<WorkspaceScriptsPayload>;
  emitStatusUpdate(workspaceId: string, workspaceDirectory: string): Promise<void>;
  list(workspaceId: string): Promise<WorkspaceScriptPayload[]>;
  launch(input: { workspaceId: string; scriptName: string }): Promise<WorkspaceScriptPayload>;
  stop(input: { workspaceId: string; scriptName: string }): Promise<WorkspaceScriptPayload>;
  start(request: StartWorkspaceScriptRequest): Promise<void>;
  /** Exposes a running service through a tunnel provider; the tunnel closes when the service stops. */
  openTunnel(input: {
    workspaceId: string;
    scriptName: string;
    providerId: string;
  }): Promise<WorkspaceScriptPayload>;
  closeTunnel(input: { workspaceId: string; scriptName: string }): Promise<WorkspaceScriptPayload>;
}

export function createWorkspaceScriptsService(deps: {
  serviceProxy: ServiceProxySubsystem | null;
  scriptRuntimeStore: WorkspaceScriptRuntimeStore | null;
  terminalManager: TerminalManager | null;
  workspaceRegistry: Pick<WorkspaceRegistry, "get">;
  projectRegistry: Pick<ProjectRegistry, "get">;
  workspaceRuntimeStore: Pick<WorkspaceRuntimeStore, "get">;
  getDaemonTcpPort: (() => number | null) | null;
  getDaemonTcpHost: (() => string | null) | null;
  serviceProxyPublicBaseUrl: string | null;
  resolveScriptHealth: ((hostname: string) => ScriptHealthState | null) | null;
  globalServicePorts?: JAgentDeskServicePortAllocation;
  logger: pino.Logger;
  emit: (message: SessionOutboundMessage) => void;
  // Script status is daemon state, so it reaches every client, not only the requester.
  publishStatusUpdate: (message: ScriptStatusUpdateMessage) => void;
  spawnWorkspaceScript: (options: SpawnWorkspaceScriptOptions) => Promise<WorktreeScriptResult>;
  /** Paseo #11490 service tunnels; absent when this daemon has no tunnel providers. */
  tunnelManager?: Pick<TunnelManager, "getExposure" | "expose" | "close"> | null;
}): WorkspaceScriptsService {
  const {
    serviceProxy,
    scriptRuntimeStore,
    terminalManager,
    workspaceRegistry,
    projectRegistry,
    workspaceRuntimeStore,
    getDaemonTcpPort,
    getDaemonTcpHost,
    serviceProxyPublicBaseUrl,
    resolveScriptHealth,
    globalServicePorts,
    logger,
    emit,
    publishStatusUpdate,
    spawnWorkspaceScript,
  } = deps;
  const tunnelManager = deps.tunnelManager ?? null;

  function resolveGitMetadata(
    workspace: PersistedWorkspaceRecord,
    project: { projectId: string; rootPath: string } | null,
  ) {
    const snapshot = workspaceRuntimeStore.get(workspace.cwd);
    const currentBranch = snapshot?.git.currentBranch ?? workspace.branch ?? null;
    if (project) {
      return {
        projectSlug: deriveProjectServiceSlug(project),
        currentBranch,
      };
    }
    return {
      projectSlug: deriveProjectSlug(
        workspace.cwd,
        snapshot?.git.isGit ? snapshot.git.remoteUrl : null,
      ),
      currentBranch,
    };
  }

  async function buildSnapshot(
    workspace: PersistedWorkspaceRecord,
    project: PersistedProjectRecord | null = null,
  ): Promise<WorkspaceScriptsPayload> {
    if (!serviceProxy || !scriptRuntimeStore) {
      return [];
    }
    const scripts = await buildWorkspaceScriptPayloads({
      workspaceId: workspace.workspaceId,
      workspaceDirectory: workspace.cwd,
      jagentdeskConfig: await readJAgentDeskConfigForProjection(workspace.cwd, logger),
      serviceProxy,
      runtimeStore: scriptRuntimeStore,
      daemonPort: getDaemonTcpPort?.() ?? null,
      serviceProxyPublicBaseUrl,
      gitMetadata: resolveGitMetadata(workspace, project),
      resolveHealth: resolveScriptHealth ?? undefined,
    });
    if (!tunnelManager) return scripts;
    for (const script of scripts) {
      const exposure = tunnelManager.getExposure(
        buildServiceTunnelExposureId(workspace.workspaceId, script.scriptName),
      );
      if (exposure) script.tunnel = toWorkspaceScriptTunnel(exposure);
    }
    return scripts;
  }

  async function emitStatusUpdate(workspaceId: string, _workspaceDirectory: string): Promise<void> {
    try {
      const workspace = await workspaceRegistry.get(workspaceId);
      if (!workspace) return;
      const project = await projectRegistry.get(workspace.projectId);
      publishStatusUpdate({
        type: "script_status_update",
        payload: { workspaceId, scripts: await buildSnapshot(workspace, project) },
      });
    } catch (error) {
      logger.warn({ err: error, workspaceId }, "Failed to project workspace script status");
    }
  }

  async function getWorkspace(workspaceId: string) {
    const workspace = await workspaceRegistry.get(workspaceId);
    if (!workspace) {
      throw new Error(`Workspace not found: ${workspaceId}`);
    }
    return workspace;
  }

  function requireAvailable(): {
    serviceProxy: ServiceProxySubsystem;
    runtimeStore: WorkspaceScriptRuntimeStore;
    terminalManager: TerminalManager;
  } {
    if (!terminalManager || !serviceProxy || !scriptRuntimeStore) {
      throw new Error("Workspace scripts are not available on this daemon");
    }
    return { serviceProxy, runtimeStore: scriptRuntimeStore, terminalManager };
  }

  async function list(workspaceId: string): Promise<WorkspaceScriptPayload[]> {
    requireAvailable();
    const workspace = await getWorkspace(workspaceId);
    const project = await projectRegistry.get(workspace.projectId);
    return buildSnapshot(workspace, project);
  }

  async function launchProcess(input: { workspaceId: string; scriptName: string }) {
    const available = requireAvailable();
    const workspace = await getWorkspace(input.workspaceId);
    const project = await projectRegistry.get(workspace.projectId);
    const gitMetadata = resolveGitMetadata(workspace, project);
    const result = await spawnWorkspaceScript({
      repoRoot: workspace.cwd,
      workspaceId: workspace.workspaceId,
      projectSlug: gitMetadata.projectSlug,
      branchName: gitMetadata.currentBranch,
      scriptName: input.scriptName,
      daemonPort: getDaemonTcpPort?.() ?? null,
      daemonListenHost: getDaemonTcpHost?.() ?? null,
      serviceProxyPublicBaseUrl,
      serviceProxy: available.serviceProxy,
      runtimeStore: available.runtimeStore,
      terminalManager: available.terminalManager,
      globalServicePorts,
      logger,
      onLifecycleChanged: () => {
        // A service that stopped or exited takes its tunnel down with it.
        if (available.runtimeStore.get(input)?.lifecycle !== "running") {
          void closeServiceTunnel(tunnelManager, workspace.workspaceId, input.scriptName).catch(
            (error) => logger.warn({ err: error }, "Failed to close a stopped service's tunnel"),
          );
        }
        void emitStatusUpdate(workspace.workspaceId, workspace.cwd);
      },
    });
    return { workspace, project, terminalId: result.terminalId };
  }

  async function launch(input: {
    workspaceId: string;
    scriptName: string;
  }): Promise<WorkspaceScriptPayload> {
    const { workspace, project } = await launchProcess(input);
    const script = (await buildSnapshot(workspace, project)).find(
      (entry) => entry.scriptName === input.scriptName,
    );
    if (!script) {
      throw new Error(`Script '${input.scriptName}' did not produce a status record`);
    }
    void emitStatusUpdate(workspace.workspaceId, workspace.cwd);
    return script;
  }

  async function stop(input: {
    workspaceId: string;
    scriptName: string;
  }): Promise<WorkspaceScriptPayload> {
    const available = requireAvailable();
    const workspace = await getWorkspace(input.workspaceId);
    const project = await projectRegistry.get(workspace.projectId);
    const runtime = available.runtimeStore.get(input);
    if (!runtime || runtime.lifecycle !== "running") {
      throw new Error(`Script '${input.scriptName}' is not running`);
    }
    if (!available.terminalManager.getTerminal(runtime.terminalId)) {
      throw new Error(`Terminal for script '${input.scriptName}' is no longer available`);
    }

    // The launcher's terminal exit listener owns route removal and runtime state updates.
    await available.terminalManager.killTerminalAndWait(runtime.terminalId);
    await closeServiceTunnel(tunnelManager, input.workspaceId, input.scriptName);

    const script = (await buildSnapshot(workspace, project)).find(
      (entry) => entry.scriptName === input.scriptName,
    );
    if (!script) {
      throw new Error(`Script '${input.scriptName}' did not produce a status record`);
    }
    void emitStatusUpdate(workspace.workspaceId, workspace.cwd);
    return script;
  }

  async function start(request: StartWorkspaceScriptRequest): Promise<void> {
    try {
      const { workspace, terminalId } = await launchProcess(request);
      void emitStatusUpdate(workspace.workspaceId, workspace.cwd);
      emit({
        type: "start_workspace_script_response",
        payload: {
          requestId: request.requestId,
          workspaceId: request.workspaceId,
          scriptName: request.scriptName,
          terminalId,
          error: null,
        },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to start workspace script";
      logger.error(
        { err: error, workspaceId: request.workspaceId, scriptName: request.scriptName },
        "Failed to start workspace script",
      );
      emit({
        type: "start_workspace_script_response",
        payload: {
          requestId: request.requestId,
          workspaceId: request.workspaceId,
          scriptName: request.scriptName,
          terminalId: null,
          error: message,
        },
      });
    }
  }

  async function scriptPayload(
    workspace: PersistedWorkspaceRecord,
    scriptName: string,
  ): Promise<WorkspaceScriptPayload> {
    const project = await projectRegistry.get(workspace.projectId);
    const script = (await buildSnapshot(workspace, project)).find(
      (entry) => entry.scriptName === scriptName,
    );
    if (!script) {
      throw new Error(`Script '${scriptName}' did not produce a status record`);
    }
    return script;
  }

  function requireTunnelManager(): Pick<TunnelManager, "expose" | "close"> {
    if (!tunnelManager) {
      throw new Error("Tunnel providers are not available on this daemon");
    }
    return tunnelManager;
  }

  async function openTunnel(input: {
    workspaceId: string;
    scriptName: string;
    providerId: string;
  }): Promise<WorkspaceScriptPayload> {
    requireAvailable();
    const tunnels = requireTunnelManager();
    const workspace = await getWorkspace(input.workspaceId);
    const current = await scriptPayload(workspace, input.scriptName);
    if (
      current.type !== "service" ||
      current.lifecycle !== "running" ||
      typeof current.port !== "number"
    ) {
      throw new Error(`Service '${input.scriptName}' is not running`);
    }
    const port = current.port;
    const project = await projectRegistry.get(workspace.projectId);
    const gitMetadata = resolveGitMetadata(workspace, project);
    await openServiceTunnel(tunnels, {
      workspaceId: workspace.workspaceId,
      scriptName: input.scriptName,
      providerId: input.providerId,
      port,
      branchName: gitMetadata.currentBranch,
      projectName: gitMetadata.projectSlug,
    });
    void emitStatusUpdate(workspace.workspaceId, workspace.cwd);
    return scriptPayload(workspace, input.scriptName);
  }

  async function closeTunnel(input: {
    workspaceId: string;
    scriptName: string;
  }): Promise<WorkspaceScriptPayload> {
    const tunnels = requireTunnelManager();
    const workspace = await getWorkspace(input.workspaceId);
    await closeServiceTunnel(tunnels, input.workspaceId, input.scriptName);
    void emitStatusUpdate(workspace.workspaceId, workspace.cwd);
    return scriptPayload(workspace, input.scriptName);
  }

  return { buildSnapshot, emitStatusUpdate, list, launch, stop, start, openTunnel, closeTunnel };
}
