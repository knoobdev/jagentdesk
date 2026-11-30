import { memo, useCallback, useMemo, type ReactElement } from "react";
import { Text, View } from "react-native";
import { FileText, Globe } from "lucide-react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import type { BrowserAgentTab } from "@jagentdesk/protocol/browser-automation/agent-tabs";
import { ComposerTrackPill, ComposerTrackRow } from "@/composer/tracks";
import { getIsElectron } from "@/constants/platform";
import { usePaneContext } from "@/panels/pane-context";
import { useHostFeature } from "@/runtime/host-features";
import { useHostRuntimeClient } from "@/runtime/host-runtime";
import { useWorkspaceDirectory } from "@/stores/session-store-hooks";
import type { Theme } from "@/styles/theme";
import { useAgentRemoteBrowserTabs, useAgentRemoteBrowserTabsSync } from "./store";
import { projectFilePath } from "./model";

const ThemedGlobe = withUnistyles(Globe);
const ThemedFileText = withUnistyles(FileText);
const muted = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const GLOBE_ICON = <ThemedGlobe size={14} uniProps={muted} />;

/**
 * Spec 04 §27f (ADR-0071): on a client without the agent's webview (phone, browser web app), the
 * tabs the agent opened in a desktop app, as a `Globe n` pill in its composer track rail. A tab of
 * a project file opens in this client's file viewer; a web page opens the live view.
 */
export const AgentRemoteBrowserTabsPill = memo(function AgentRemoteBrowserTabsPill({
  serverId,
  agentId,
}: {
  serverId: string;
  agentId: string;
}): ReactElement | null {
  // COMPAT(browserTabsView): added in v0.12.6, remove gate after 2027-06-01.
  const supported = useHostFeature(serverId, "browserTabsView");
  if (getIsElectron() || !supported) return null;
  return <AgentRemoteBrowserTabsPillContent serverId={serverId} agentId={agentId} />;
});

function AgentRemoteBrowserTabsPillContent({
  serverId,
  agentId,
}: {
  serverId: string;
  agentId: string;
}): ReactElement | null {
  const { t } = useTranslation();
  const client = useHostRuntimeClient(serverId);
  // The sheet renders in a portal outside the pane, so the rows get the pane's actions as props.
  const { workspaceId, openTab, openFileInWorkspace } = usePaneContext();
  const workspaceRoot = useWorkspaceDirectory(serverId, workspaceId);
  const openFile = useCallback(
    (path: string) => openFileInWorkspace({ location: { path }, disposition: "main" }),
    [openFileInWorkspace],
  );
  const openLive = useCallback(
    (browserId: string) => openTab({ kind: "browser", browserId }),
    [openTab],
  );
  useAgentRemoteBrowserTabsSync({ client, serverId, agentId, enabled: true });
  const tabs = useAgentRemoteBrowserTabs(serverId, agentId);
  const segments = useMemo(() => [{ bucket: null, text: String(tabs.length) }], [tabs.length]);
  if (tabs.length === 0) return null;
  const tooltip = t("browserTabs.pill.tooltip");
  return (
    <ComposerTrackPill
      segments={segments}
      leading={GLOBE_ICON}
      tooltip={tooltip}
      accessibilityLabel={`${tooltip}: ${tabs.length}`}
      panelTitle={t("browserTabs.title")}
      testID="composer-remote-browser-tabs-pill"
    >
      {tabs.toReversed().map((tab) => (
        <RemoteBrowserTabRow
          key={tab.browserId}
          tab={tab}
          workspaceRoot={workspaceRoot}
          onOpenFile={openFile}
          onOpenLive={openLive}
        />
      ))}
    </ComposerTrackPill>
  );
}

function RemoteBrowserTabRow({
  tab,
  workspaceRoot,
  onOpenFile,
  onOpenLive,
}: {
  tab: BrowserAgentTab;
  workspaceRoot: string | null;
  onOpenFile: (path: string) => void;
  onOpenLive: (browserId: string) => void;
}): ReactElement {
  const { t } = useTranslation();
  const filePath = projectFilePath(tab.filePath, workspaceRoot);
  const canOpen = filePath !== null || (tab.available && tab.live);
  const handlePress = useCallback(() => {
    if (filePath !== null) onOpenFile(filePath);
    else onOpenLive(tab.browserId);
  }, [filePath, onOpenFile, onOpenLive, tab.browserId]);
  // A project file opens here whether or not a desktop holds the tab.
  let where: string | null = null;
  if (tab.available && (filePath !== null || tab.live))
    where = t("browserTabs.remote.onDevice", { device: tab.device });
  else if (filePath === null && !tab.available) where = t("browserTabs.remote.openOnDesktop");
  else if (filePath === null) where = t("browserTabs.remote.updateDesktop");
  return (
    <ComposerTrackRow
      onPress={canOpen ? handlePress : undefined}
      accessibilityLabel={tab.title || tab.url}
      testID="remote-browser-tabs-row"
    >
      <View style={styles.row}>
        {filePath !== null ? (
          <ThemedFileText size={16} uniProps={muted} />
        ) : (
          <ThemedGlobe size={16} uniProps={muted} />
        )}
        <View style={styles.text}>
          <Text style={styles.title} numberOfLines={1}>
            {tab.title || (filePath ?? tab.url) || t("browserTabs.untitled")}
          </Text>
          <Text style={styles.detail} numberOfLines={1}>
            {filePath ?? tab.url}
          </Text>
          {where ? (
            <Text style={styles.detail} numberOfLines={1} testID="remote-browser-tabs-row-where">
              {where}
            </Text>
          ) : null}
        </View>
      </View>
    </ComposerTrackRow>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  row: {
    minHeight: 56,
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[3],
  },
  text: { flex: 1, minWidth: 0, gap: 2 },
  title: { fontSize: 14, color: theme.colors.foreground },
  detail: { fontSize: 13, color: theme.colors.foregroundMuted },
}));
