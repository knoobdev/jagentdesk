import { useCallback, useMemo, useState } from "react";
import { Text, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { Plug, Settings2 } from "lucide-react-native";
import type { McpServerSummary } from "@jagentdesk/protocol/mcp-manager/rpc-schemas";
import {
  Button,
  ComposerTrackActions,
  ComposerTrackMark,
  ComposerTrackPill,
  ComposerTrackRow,
  buildSettingsHostSectionRoute,
  router,
  useHostRuntimeClient,
  useToast,
  type BuiltinAgentProps,
  type Theme,
} from "../../../packages/app/src/plugins/builtin/host-api";
import { useMcpConnect } from "./connect";
import { useAgentMcpIds, useMcpServers } from "./hooks";
import { mcpPillBucket, mcpStatusBucket, mcpStatusKey } from "./status";
import { errorText, mcpHostStore, mcpRequest } from "./store";

// "MCP" in the agent's tracker row (spec 46.6): only while the agent uses at least one server. The
// panel lists them — status dot, tool count, "Connect" when sign-in is needed, "Stop using" — and
// "Manage" opens Settings → host → MCP servers. Popover on wide screens, sheet on phones (the
// track pill decides).

export function McpAgentPill({ serverId, agentId }: BuiltinAgentProps) {
  const { t } = useTranslation();
  const ids = useAgentMcpIds(serverId, agentId);
  const { servers } = useMcpServers(serverId);
  const [open, setOpen] = useState(false);
  const used = useMemo(
    () =>
      (ids ?? []).flatMap((id) => {
        const server = servers?.find((entry) => entry.id === id);
        return server ? [server] : [];
      }),
    [ids, servers],
  );
  const segments = useMemo(
    () => [
      {
        bucket: mcpPillBucket(used.map((server) => server.status)),
        text: t("mcpManager.pill.count", { count: used.length }),
      },
    ],
    [t, used],
  );
  const openSettings = useCallback(() => {
    router.push(buildSettingsHostSectionRoute(serverId, "mcp-servers"));
  }, [serverId]);
  if (used.length === 0) return null;
  return (
    <ComposerTrackPill
      testID="mcp-pill"
      panelTitle={t("mcpManager.pill.panelTitle")}
      segments={segments}
      leading={PLUG_ICON}
      accessibilityLabel={t("mcpManager.pill.accessibility", { count: used.length })}
      open={open}
      onOpenChange={setOpen}
    >
      <ComposerTrackActions>
        <ManageRow onPress={openSettings} />
      </ComposerTrackActions>
      {used.map((server) => (
        <McpPillRow key={server.id} serverId={serverId} agentId={agentId} server={server} />
      ))}
    </ComposerTrackPill>
  );
}

function ManageRow({ onPress }: { onPress: () => void }) {
  const { t } = useTranslation();
  const renderRow = useCallback(
    ({ active }: { active: boolean }) => (
      <>
        <ThemedSettings size={14} uniProps={active ? foreground : muted} />
        <Text style={styles.rowLabel} numberOfLines={1}>
          {t("mcpManager.pill.manage")}
        </Text>
      </>
    ),
    [t],
  );
  return (
    <ComposerTrackRow
      accessibilityLabel={t("mcpManager.pill.manage")}
      testID="mcp-pill-manage"
      onPress={onPress}
    >
      {renderRow}
    </ComposerTrackRow>
  );
}

function McpPillRow({
  serverId,
  agentId,
  server,
}: {
  serverId: string;
  agentId: string;
  server: McpServerSummary;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const client = useHostRuntimeClient(serverId);
  const { connect } = useMcpConnect(serverId);
  const [busy, setBusy] = useState(false);
  const needsSignIn = server.status === "needs_sign_in";
  const handleConnect = useCallback(
    () => connect(server.id, agentId),
    [agentId, connect, server.id],
  );
  const handleStopUsing = useCallback(() => {
    if (!client) return;
    setBusy(true);
    mcpRequest(client, "mcp_manager.agent.stop_using.request", { agentId, id: server.id })
      .then((payload) => mcpHostStore(client).applyAgentIds(agentId, payload.ids))
      .catch((error: unknown) => toast.error(errorText(error)))
      .finally(() => setBusy(false));
  }, [agentId, client, server.id, toast]);
  const facts = [
    t(mcpStatusKey(server.status)),
    t("mcpManager.pill.tools", { count: server.toolCount }),
  ].join(" · ");

  const renderRow = useCallback(
    () => (
      <>
        <ComposerTrackMark bucket={mcpStatusBucket(server.status)} />
        <View style={styles.rowText}>
          <Text style={styles.rowTitle} numberOfLines={1}>
            {server.name}
          </Text>
          <Text style={styles.rowFacts} numberOfLines={1}>
            {facts}
          </Text>
        </View>
        <View style={styles.actions}>
          {needsSignIn ? (
            <Button
              size="xs"
              variant="secondary"
              onPress={handleConnect}
              testID={`mcp-pill-connect-${server.id}`}
            >
              {t("mcpManager.connect.connect")}
            </Button>
          ) : null}
          <Button
            size="xs"
            variant="ghost"
            disabled={busy || !client}
            onPress={handleStopUsing}
            testID={`mcp-pill-stop-${server.id}`}
          >
            {t("mcpManager.pill.stopUsing")}
          </Button>
        </View>
      </>
    ),
    [
      busy,
      client,
      facts,
      handleConnect,
      handleStopUsing,
      needsSignIn,
      server.id,
      server.name,
      server.status,
      t,
    ],
  );
  return (
    <ComposerTrackRow accessibilityLabel={server.name} testID={`mcp-pill-row-${server.id}`}>
      {renderRow}
    </ComposerTrackRow>
  );
}

const ThemedPlug = withUnistyles(Plug);
const ThemedSettings = withUnistyles(Settings2);
const muted = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const foreground = (theme: Theme) => ({ color: theme.colors.foreground });
const PLUG_ICON = <ThemedPlug size={14} uniProps={muted} />;

const styles = StyleSheet.create((theme) => ({
  rowLabel: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: "auto",
    minWidth: 0,
    fontSize: theme.fontSize.base,
    color: theme.colors.foreground,
  },
  rowText: { flexGrow: 1, flexShrink: 1, flexBasis: "auto", minWidth: 0 },
  rowTitle: { fontSize: theme.fontSize.base, color: theme.colors.foreground },
  rowFacts: { fontSize: theme.fontSize.sm, color: theme.colors.foregroundMuted },
  // Always shown: the row itself is not pressable, so it has no hover state to reveal them with.
  actions: { flexDirection: "row", alignItems: "center", gap: theme.spacing[1] },
}));
