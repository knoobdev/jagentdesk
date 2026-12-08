import type { PluginClientStateSource } from "@jagentdesk/plugin/client/host";
import type { CommandCenterContribution } from "@/command-center/contributions";
import { getCommandCenterIcon } from "@/command-center/icon";
import { resolvePluginIcon } from "../icons";
import { resolvePluginPanelOpenLocation } from "../workspace-panels/locations";
import type { PluginSurfaceRuntime } from "../surface-runtime";
import type { InstalledPlugin } from "../types";
import { createPluginCapabilities, type PluginNavigation } from "../actions";
import { pluginWorkspaceLayoutSource } from "../workspace-layout";
import { pluginRegistryId } from "../shortcuts";
import { pluginTextString } from "../shortcuts/connect";
import type { ShortcutKey } from "@/utils/format-shortcut";

export interface PluginCommandCenterSource {
  plugins: readonly InstalledPlugin[];
  runtime(plugin: InstalledPlugin): PluginSurfaceRuntime;
  state: PluginClientStateSource;
  workspaceId: string | null;
  agentId: string | null;
  navigation: PluginNavigation;
  reportError(error: unknown): void;
  /** The plugin's display name, the title of its group. */
  pluginName(pluginId: string): string;
  /** The keys a row shows for a registry action id, if it has any. */
  shortcutKeys(actionId: string): ShortcutKey[][] | null;
  /** Whether a registry action can run now; a row for one that cannot is left out. */
  canDispatch(actionId: string): boolean;
  /** Runs a registry action the way its keys do. */
  dispatch(actionId: string): void;
}

function shortcutKeysOrNothing(keys: ShortcutKey[][] | null): { shortcutKeys?: ShortcutKey[][] } {
  return keys ? { shortcutKeys: keys } : {};
}

export function buildPluginCommandCenterContributions(
  source: PluginCommandCenterSource,
): CommandCenterContribution[] {
  const contributions: CommandCenterContribution[] = [];
  for (const plugin of source.plugins) {
    for (const [rank, item] of plugin.commandCenterItems.entries()) {
      if ("action" in item) {
        const action = plugin.actions.find((candidate) => candidate.id === item.action);
        if (!action) continue;
        if (action.context === "workspace" && !source.workspaceId) continue;
        if (action.context === "agent" && (!source.workspaceId || !source.agentId)) continue;
        const actionId = pluginRegistryId(plugin.id, action.id);
        if (!source.canDispatch(actionId)) continue;
        contributions.push({
          id: `${plugin.id}:${item.id}`,
          group: `plugin:${plugin.id}`,
          groupRank: 5,
          rank,
          keywords: item.keywords ?? [],
          visibility: "always",
          presentation: {
            kind: "action",
            title: pluginTextString(action.title),
            sectionTitle: source.pluginName(plugin.id),
            ...(action.icon !== undefined
              ? { icon: getCommandCenterIcon(resolvePluginIcon(action.icon)) }
              : {}),
            ...shortcutKeysOrNothing(source.shortcutKeys(actionId)),
          },
          run: () => source.dispatch(actionId),
        });
        continue;
      }
      if (item.context === "workspace" && !source.workspaceId) continue;
      if (item.context === "agent" && (!source.workspaceId || !source.agentId)) continue;
      const run = async () => {
        const runtime = source.runtime(plugin);
        const common = createPluginCapabilities(plugin, runtime, source.navigation);
        try {
          if (item.context === "global") {
            await item.onSelect({ context: "global", ...common });
            return;
          }
          const workspace = source.workspaceId
            ? source.state.getWorkspace(source.workspaceId)
            : null;
          if (!workspace) return;
          const workspaceLayout = pluginWorkspaceLayoutSource(plugin).layout(workspace.id);
          if (item.context === "workspace") {
            await item.onSelect({
              context: "workspace",
              ...common,
              workspace,
              workspaceLayout,
              openPanel(panelId, options) {
                const panel = plugin.workspacePanels.find(
                  (candidate) => candidate.id === panelId && candidate.context === "workspace",
                );
                if (!panel) throw new Error(`Workspace panel is unavailable: ${panelId}`);
                const location = resolvePluginPanelOpenLocation(panel, options?.location);
                source.navigation.openWorkspacePanel(plugin.id, panelId, location);
              },
            });
            return;
          }
          const agent = source.agentId ? source.state.getAgent(source.agentId) : null;
          if (!agent) return;
          await item.onSelect({
            context: "agent",
            ...common,
            workspace,
            agent,
            workspaceLayout,
            openPanel(panelId, options) {
              const panel = plugin.workspacePanels.find((candidate) => candidate.id === panelId);
              if (!panel) throw new Error(`Workspace panel is unavailable: ${panelId}`);
              const location = resolvePluginPanelOpenLocation(panel, options?.location);
              if (panel.context === "workspace") {
                source.navigation.openWorkspacePanel(plugin.id, panelId, location);
                return;
              }
              source.navigation.openAgentPanel(plugin.id, panelId, agent.id, location);
            },
          });
        } catch (error) {
          source.reportError(error);
        } finally {
          await runtime.jagentdesk.dispose().catch(source.reportError);
        }
      };
      contributions.push({
        id: `${plugin.id}:${item.id}`,
        group: `plugin:${plugin.id}`,
        groupRank: 5,
        rank,
        keywords: item.keywords ?? [],
        visibility: "always",
        presentation: {
          kind: "action",
          title: item.title,
          sectionTitle: source.pluginName(plugin.id),
          icon: getCommandCenterIcon(resolvePluginIcon(item.icon)),
        },
        run,
      });
    }
  }
  return contributions;
}
