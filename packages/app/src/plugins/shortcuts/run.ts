import type { ActionDeclined } from "@/actions";
import {
  createPluginAgentActionContext,
  createPluginCapabilities,
  createPluginWorkspaceActionContext,
} from "../actions";
import { createPluginClientStateSource } from "../client-state/source";
import { getPluginLocation } from "../location";
import { createPluginNavigation } from "../navigation";
import type { InstalledPlugin, PluginActionEntry } from "../types";
import { getHostRuntimeStore } from "@/runtime/host-runtime";
import { createPluginSurfaceRuntime } from "../surface-runtime";

const DECLINED: ActionDeclined = { handled: false };

/**
 * Runs a plugin action's `run` on the plugin's host. A workspace or agent
 * action needs the user to be in that workspace or agent on this host, and
 * declines otherwise.
 */
export function runPluginAction(
  plugin: InstalledPlugin,
  action: PluginActionEntry,
): void | ActionDeclined | Promise<void> {
  const location = getPluginLocation();
  const here = location?.serverId === plugin.serverId ? location : null;
  const workspaceId = here?.workspaceId ?? null;
  const navigation = createPluginNavigation({ serverId: plugin.serverId, workspaceId });
  // JAgentDesk plugin capabilities need a runtime on the plugin's host, made per run as the
  // Command Center's plugin rows do; it is disposed when the run settles.
  const runtime = createPluginSurfaceRuntime(
    getHostRuntimeStore().getClient(plugin.serverId),
    plugin,
  );
  if (!runtime) return DECLINED;
  const settle = (result: void | ActionDeclined | Promise<void>) => {
    if (result instanceof Promise) {
      return result.finally(() => void runtime.jagentdesk.dispose().catch(() => undefined));
    }
    void runtime.jagentdesk.dispose().catch(() => undefined);
    return result;
  };
  if (action.context === "global") {
    return settle(
      action.run?.({ context: "global", ...createPluginCapabilities(plugin, runtime, navigation) }),
    );
  }
  if (workspaceId === null) return settle(DECLINED);
  const state = createPluginClientStateSource(plugin.serverId);
  if (action.context === "workspace") {
    const context = createPluginWorkspaceActionContext({
      plugin,
      runtime,
      navigation,
      state,
      workspaceId,
    });
    return settle(context ? action.run?.(context) : DECLINED);
  }
  const agentId = here?.agentId ?? null;
  if (agentId === null) return settle(DECLINED);
  const context = createPluginAgentActionContext({
    plugin,
    runtime,
    navigation,
    state,
    workspaceId,
    agentId,
  });
  return settle(context ? action.run?.(context) : DECLINED);
}
