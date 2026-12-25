import { promises as fs } from "node:fs";
import type { Logger } from "pino";
import { z } from "zod";
import { getRemoteParentServerId } from "@jagentdesk/protocol/agent-labels";
import { writeJsonFileAtomic } from "../atomic-file.js";
import type { WorkspaceRegistry } from "../workspace-registry.js";
import type { StoredAgentRecord } from "./agent-storage.js";

/** Workspaces this home already showed, so one hidden again later stays hidden. */
const ShownStateSchema = z.object({ shown: z.array(z.string()) });

export interface ShowRemoteCreatedWorkspacesInput {
  serverId: string;
  /** Every stored agent, archived ones included. */
  agents: StoredAgentRecord[];
  workspaceRegistry: Pick<WorkspaceRegistry, "list" | "update">;
  statePath: string;
  logger: Logger;
}

async function readShown(statePath: string): Promise<string[]> {
  try {
    return ShownStateSchema.parse(JSON.parse(await fs.readFile(statePath, "utf8"))).shown;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

/**
 * Spec 39.4: before v0.16.0 a create from another host's agent with `background: true` also made a
 * hidden workspace, and an agent in a hidden workspace is in no list. At start, each hidden,
 * unarchived workspace that holds an agent another host created is shown, once per workspace.
 * Workspaces holding only this host's agents, bots or internal agents are left alone. A hidden
 * workspace from a remote `create_workspace` with no agent carries nothing that names its creator,
 * so it stays hidden. Returns the workspaces it showed.
 *
 * It runs while the daemon starts, so a full disk or an unreadable state file must not stop it: the
 * workspaces then stay hidden until a later start.
 */
export async function showRemoteCreatedWorkspaces(
  input: ShowRemoteCreatedWorkspacesInput,
): Promise<string[]> {
  try {
    return await showHiddenWorkspaces(input);
  } catch (error) {
    input.logger.warn(
      { err: error, statePath: input.statePath },
      "Could not show the hidden workspaces that hold agents created by another host",
    );
    return [];
  }
}

async function showHiddenWorkspaces(input: ShowRemoteCreatedWorkspacesInput): Promise<string[]> {
  const holdingRemoteAgents = new Set<string>();
  for (const agent of input.agents) {
    if (agent.workspaceId && getRemoteParentServerId(agent.labels, input.serverId)) {
      holdingRemoteAgents.add(agent.workspaceId);
    }
  }
  if (holdingRemoteAgents.size === 0) return [];

  const alreadyShown = new Set(await readShown(input.statePath));
  const toShow = (await input.workspaceRegistry.list())
    .filter(
      (workspace) =>
        workspace.background &&
        !workspace.archivedAt &&
        holdingRemoteAgents.has(workspace.workspaceId) &&
        !alreadyShown.has(workspace.workspaceId),
    )
    .map((workspace) => workspace.workspaceId);
  if (toShow.length === 0) return [];

  for (const workspaceId of toShow) {
    await input.workspaceRegistry.update(workspaceId, (record) => ({
      ...record,
      background: false,
    }));
  }
  await writeJsonFileAtomic(input.statePath, { shown: [...alreadyShown, ...toShow] });
  input.logger.info(
    { count: toShow.length, workspaceIds: toShow },
    "Showed hidden workspaces that hold agents created by another host",
  );
  return toShow;
}
