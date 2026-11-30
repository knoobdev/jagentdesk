// Home Chat as a pane (spec 37.4.2 "tracker rail like an agent chat"): the timeline's subagent rows,
// the Subagents and background work pills and their rows read the pane they sit in to open what
// they point at. A bot page has no workspace layout, so a subagent or a background task opens as
// the centre's second tab beside Home Chat, and a JAgentDesk child agent opens where agents open.
import { useCallback, useMemo, type ReactNode } from "react";
import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import type { Bot } from "@jagentdesk/protocol/bots/types";
import type { Theme } from "@/styles/theme";
import {
  createPaneFocusContextValue,
  PaneFocusProvider,
  PaneProvider,
  type PaneContextValue,
} from "@/panels/pane-context";
import { AgentTracks } from "@/panels/agent-tracks";
import { getPanelRegistration } from "@/panels/panel-registry";
import { ensurePanelsRegistered } from "@/panels/register-panels";
import { SheetPaneHostProvider } from "@/screens/workspace/sheet-pane";
import { useSessionStore } from "@/stores/session-store";
import { navigateToAgent } from "@/utils/navigate-to-agent";
import type { WorkspaceTabTarget } from "@/workspace-tabs/model";
import type { WorkspaceFileOpenRequest } from "@/workspace/file-open";
import { AgentTimeline } from "./chat";
import { botCentrePaneFor, useBotPanelStore, type BotCentrePane } from "./panel-store";

const noop = () => {};

function useAgentWorkspaceId(serverId: string, agentId: string): string {
  return useSessionStore((state) => {
    const session = state.sessions[serverId];
    const agent = session?.agents.get(agentId) ?? session?.agentDetails.get(agentId);
    return agent?.workspaceId ?? "";
  });
}

/** Where a pane on the bot page sends what its rows open. */
function useBotPaneValue({
  serverId,
  bot,
  agentId,
  target,
}: {
  serverId: string;
  bot: Bot;
  agentId: string;
  target: WorkspaceTabTarget;
}): PaneContextValue {
  const workspaceId = useAgentWorkspaceId(serverId, agentId);
  const openTab = useCallback(
    (next: WorkspaceTabTarget) => {
      const pane = botCentrePaneFor(next);
      if (pane) {
        useBotPanelStore.getState().setOpenPane(bot.id, pane);
        return;
      }
      if (next.kind === "agent") navigateToAgent({ serverId, agentId: next.agentId });
    },
    [bot.id, serverId],
  );
  const showHome = useCallback(
    () => useBotPanelStore.getState().setOpenPane(bot.id, null),
    [bot.id],
  );
  const openFileInWorkspace = useCallback(
    (request: WorkspaceFileOpenRequest) =>
      useBotPanelStore.getState().setOpenFile(bot.id, request.location.path),
    [bot.id],
  );
  const tabId = target.kind === "agent" ? `bot-home-${bot.id}` : `bot-pane-${bot.id}`;
  return useMemo(
    () => ({
      serverId,
      workspaceId,
      tabId,
      target,
      openTab,
      closeCurrentTab: showHome,
      retargetCurrentTab: openTab,
      openFileInWorkspace,
      openImportSheet: noop,
    }),
    [serverId, workspaceId, tabId, target, openTab, showHome, openFileInWorkspace],
  );
}

function BotPane({ value, children }: { value: PaneContextValue; children: ReactNode }) {
  const focus = useMemo(
    () => createPaneFocusContextValue({ isWorkspaceFocused: true, isPaneFocused: true }),
    [],
  );
  // No workspace sheets here: a row opens its detail through `openTab`, never as a sheet page.
  return (
    <SheetPaneHostProvider value={null}>
      <PaneProvider value={value}>
        <PaneFocusProvider value={focus}>{children}</PaneFocusProvider>
      </PaneProvider>
    </SheetPaneHostProvider>
  );
}

/** The bot's home agent as a pane: what its timeline rows and rail pills open lands on the bot page. */
export function BotHomePane({
  serverId,
  bot,
  agentId,
  children,
}: {
  serverId: string;
  bot: Bot;
  agentId: string;
  children: ReactNode;
}) {
  const target = useMemo<WorkspaceTabTarget>(() => ({ kind: "agent", agentId }), [agentId]);
  const value = useBotPaneValue({ serverId, bot, agentId, target });
  return <BotPane value={value}>{children}</BotPane>;
}

/** Home Chat's timeline with the agent chat's tracker rail over its foot. */
export function BotHomeConversation({
  serverId,
  bot,
  agentId,
}: {
  serverId: string;
  bot: Bot;
  agentId: string;
}) {
  return (
    <BotHomePane serverId={serverId} bot={bot} agentId={agentId}>
      <View style={styles.pane} testID="bot-home-conversation">
        <AgentTimeline serverId={serverId} agentId={agentId} trackRail />
        {/* Background work, subagents, browser tabs and plugin pills, as in an agent chat. */}
        <AgentTracks serverId={serverId} agentId={agentId} parentAgentId={null} />
      </View>
    </BotHomePane>
  );
}

function paneAgentId(pane: BotCentrePane): string {
  return pane.kind === "provider_subagent" ? pane.parentAgentId : pane.agentId;
}

/** The centre's second tab: the same detail an agent chat opens as a workspace tab. */
export function BotCentrePaneView({
  serverId,
  bot,
  pane,
}: {
  serverId: string;
  bot: Bot;
  pane: BotCentrePane;
}) {
  ensurePanelsRegistered();
  const value = useBotPaneValue({ serverId, bot, agentId: paneAgentId(pane), target: pane });
  const Panel = getPanelRegistration(pane.kind)?.component;
  if (!Panel) return null;
  return (
    <View style={styles.pane} testID={`bot-centre-pane-${pane.kind}`}>
      <BotPane value={value}>
        <Panel />
      </BotPane>
    </View>
  );
}

/** The tab's label: the subagent's task or the background command, as its workspace tab says. */
export function BotCentrePaneLabel({
  serverId,
  bot,
  pane,
  active,
}: {
  serverId: string;
  bot: Bot;
  pane: BotCentrePane;
  active: boolean;
}) {
  ensurePanelsRegistered();
  const registration = getPanelRegistration(pane.kind);
  if (!registration) return null;
  return (
    <BotCentrePaneDescriptorLabel
      registration={registration}
      serverId={serverId}
      bot={bot}
      pane={pane}
      active={active}
    />
  );
}

function BotCentrePaneDescriptorLabel({
  registration,
  serverId,
  bot,
  pane,
  active,
}: {
  registration: NonNullable<ReturnType<typeof getPanelRegistration>>;
  serverId: string;
  bot: Bot;
  pane: BotCentrePane;
  active: boolean;
}) {
  const workspaceId = useAgentWorkspaceId(serverId, paneAgentId(pane));
  const descriptor = registration.useDescriptor(pane, {
    serverId,
    workspaceId,
    tabId: `bot-pane-${bot.id}`,
  });
  const textStyle = useMemo(() => [styles.label, active && styles.labelActive], [active]);
  return (
    <Text style={textStyle} numberOfLines={1} testID="bot-centre-pane-tab-label">
      {descriptor.label}
    </Text>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  pane: { flex: 1, minHeight: 0 },
  label: { flexShrink: 1, fontSize: 14, fontWeight: "500", color: theme.colors.foregroundMuted },
  labelActive: { color: theme.colors.foreground },
}));
