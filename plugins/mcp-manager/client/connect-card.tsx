import { useCallback, useState } from "react";
import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import {
  McpConnectTimelineDataSchema,
  McpConnectedTimelineDataSchema,
  type McpConnectTimelineData,
} from "@jagentdesk/protocol/mcp-manager/rpc-schemas";
import {
  ChatActionCard,
  ChatCardButton,
  type BuiltinTimelineRendererProps,
} from "../../../packages/app/src/plugins/builtin/host-api";
import { ApiKeyDialog } from "./api-key-dialog";
import { useMcpConnect } from "./connect";
import { useMcpConnectState, useMcpServer } from "./hooks";
import { connectCardView } from "./model";

// The Connect card (spec 46.4): `mcp_connect` adds it to the chat. "Connect" opens the provider's
// sign-in page; the card then shows "Waiting for sign-in…" with Cancel until the daemon reports
// the result: "Connected", or "Sign-in timed out" with "Try again". A key-based server opens the
// "Connect {{name}}" dialog instead.

export function ConnectTimelineRow({ serverId, agentId, item }: BuiltinTimelineRendererProps) {
  const parsed = McpConnectTimelineDataSchema.safeParse(item.data);
  return parsed.success ? (
    <McpConnectCard serverId={serverId} agentId={agentId} data={parsed.data} />
  ) : null;
}

export function McpConnectCard({
  serverId,
  agentId,
  data,
}: {
  serverId: string;
  agentId?: string;
  data: McpConnectTimelineData;
}) {
  const { t } = useTranslation();
  const server = useMcpServer(serverId, data.mcpId);
  const state = useMcpConnectState(serverId, data.mcpId);
  const { available, connect, cancel } = useMcpConnect(serverId);
  const [dialogOpen, setDialogOpen] = useState(false);
  const view = connectCardView(state, server);
  const name = server?.name ?? data.name;
  const usesKey = data.auth === "api_key";
  const fields = server?.auth.fields ?? data.fields ?? [];

  const handleConnect = useCallback(() => {
    if (usesKey) setDialogOpen(true);
    else connect(data.mcpId, agentId);
  }, [agentId, connect, data.mcpId, usesKey]);
  const handleCancel = useCallback(() => cancel(data.mcpId), [cancel, data.mcpId]);
  const closeDialog = useCallback(() => setDialogOpen(false), []);

  let status: string | null = null;
  if (view.kind === "waiting") status = t("mcpManager.connect.waiting");
  else if (view.kind === "connected") status = t("mcpManager.connect.connected");
  else if (view.kind === "timed_out") status = t("mcpManager.connect.timedOut");
  else if (view.kind === "failed")
    status = view.message
      ? `${t("mcpManager.connect.failed")}: ${view.message}`
      : t("mcpManager.connect.failed");

  let actions: React.ReactNode = null;
  if (view.kind === "connect" || view.kind === "starting") {
    actions = (
      <ChatCardButton
        label={t("mcpManager.connect.connect")}
        primary
        loading={view.kind === "starting"}
        disabled={!available}
        onPress={handleConnect}
        testID="mcp-connect-button"
      />
    );
  } else if (view.kind === "waiting") {
    actions = (
      <ChatCardButton
        label={t("mcpManager.connect.cancel")}
        icon="x"
        onPress={handleCancel}
        testID="mcp-connect-cancel"
      />
    );
  } else if (view.kind === "timed_out" || view.kind === "failed") {
    actions = (
      <ChatCardButton
        label={t("mcpManager.connect.tryAgain")}
        primary
        disabled={!available}
        onPress={handleConnect}
        testID="mcp-connect-retry"
      />
    );
  }

  return (
    <>
      <ChatActionCard
        title={t("mcpManager.connect.title", { name })}
        actions={actions}
        testID="mcp-connect-card"
      >
        {status ? (
          <View style={styles.status}>
            <Text
              style={view.kind === "connected" ? styles.statusSuccess : styles.statusText}
              testID={`mcp-connect-status-${view.kind}`}
            >
              {status}
            </Text>
          </View>
        ) : null}
      </ChatActionCard>
      {usesKey ? (
        <ApiKeyDialog
          serverId={serverId}
          mcpId={data.mcpId}
          name={name}
          agentId={agentId}
          fields={fields}
          visible={dialogOpen}
          onClose={closeDialog}
        />
      ) : null}
    </>
  );
}

/** `{{name}} connected · {{n}} tools`, the row the daemon adds once the server answers. */
export function ConnectedTimelineRow({ item }: BuiltinTimelineRendererProps) {
  const { t } = useTranslation();
  const parsed = McpConnectedTimelineDataSchema.safeParse(item.data);
  if (!parsed.success) return null;
  return (
    <Text style={styles.connectedRow} testID="mcp-connected-row">
      {t("mcpManager.connected", { name: parsed.data.name, count: parsed.data.toolCount })}
    </Text>
  );
}

const styles = StyleSheet.create((theme) => ({
  status: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2] },
  statusText: { fontSize: theme.fontSize.sm, lineHeight: 20, color: theme.colors.foregroundMuted },
  statusSuccess: { fontSize: theme.fontSize.sm, lineHeight: 20, color: theme.colors.statusSuccess },
  connectedRow: {
    fontSize: theme.fontSize.sm,
    lineHeight: 20,
    color: theme.colors.foregroundMuted,
    paddingVertical: theme.spacing[1],
  },
}));
