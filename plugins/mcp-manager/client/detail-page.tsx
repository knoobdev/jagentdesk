import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, Text, View, type PressableStateCallbackType } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { ArrowLeft, ChevronRight } from "lucide-react-native";
import type {
  McpLogLine,
  McpServerDetail,
  McpServerSummary,
  McpTool,
} from "@jagentdesk/protocol/mcp-manager/rpc-schemas";
import {
  Button,
  CODE_SURFACE_DATASET,
  ComposerTrackMark,
  ExternalLink,
  FormTextInput,
  SettingsSection,
  buildSettingsHostSectionRoute,
  confirmDialog,
  navigateToAgent,
  router,
  settingsStyles,
  useHostRuntimeClient,
  useIsCompactFormFactor,
  useSessionStore,
  useToast,
  type Theme,
} from "../../../packages/app/src/plugins/builtin/host-api";
import { ApiKeyDialog } from "./api-key-dialog";
import { useMcpConnect } from "./connect";
import { useMcpConnectState, useMcpServer, useMcpServers } from "./hooks";
import { toolHints } from "./model";
import { mcpStatusBucket, mcpStatusKey } from "./status";
import { errorText, mcpHostStore, mcpRequest } from "./store";

// One installed MCP server (spec 46.6): Use when (editable), tools with their hints, the agents
// using it, recent output (secrets redacted by the daemon), Connect / Disconnect, Restart and
// Remove. The route names the server, so the page never asks which one.

const LOG_LIMIT = 200;

export function McpServerDetailPage({ serverId, id }: { serverId: string; id: string }) {
  const { t } = useTranslation();
  const { servers } = useMcpServers(serverId);
  const server = useMcpServer(serverId, id);
  const isCompact = useIsCompactFormFactor();
  if (servers !== null && !server) {
    return (
      <View style={styles.page}>
        {isCompact ? null : <BackLink serverId={serverId} />}
        <Text style={styles.muted} testID="mcp-server-missing">
          {t("mcpManager.settings.notFound")}
        </Text>
      </View>
    );
  }
  if (!server) return null;
  return (
    <View style={styles.page} testID="mcp-server-detail">
      {isCompact ? null : <BackLink serverId={serverId} />}
      <Overview serverId={serverId} server={server} />
      <UseWhen serverId={serverId} server={server} />
      <DetailSections serverId={serverId} server={server} />
    </View>
  );
}

function BackLink({ serverId }: { serverId: string }) {
  const { t } = useTranslation();
  const back = useCallback(
    () => router.navigate(buildSettingsHostSectionRoute(serverId, "mcp-servers")),
    [serverId],
  );
  return (
    <Button
      variant="ghost"
      size="sm"
      leftIcon={ArrowLeft}
      onPress={back}
      style={styles.backButton}
      testID="mcp-server-back"
    >
      {t("mcpManager.settings.back")}
    </Button>
  );
}

function Overview({ serverId, server }: { serverId: string; server: McpServerSummary }) {
  const { t } = useTranslation();
  const toast = useToast();
  const client = useHostRuntimeClient(serverId);
  const { connect, cancel } = useMcpConnect(serverId);
  const connectState = useMcpConnectState(serverId, server.id);
  const [busy, setBusy] = useState<string | null>(null);
  const [keyDialog, setKeyDialog] = useState(false);
  const usesKey = server.auth.kind === "api_key";
  const signsIn = server.auth.kind !== "none";
  const waiting = connectState.phase === "waiting" || connectState.phase === "starting";

  const run = useCallback(
    async (action: string, work: () => Promise<void>) => {
      setBusy(action);
      try {
        await work();
      } catch (error) {
        toast.error(errorText(error));
      } finally {
        setBusy(null);
      }
    },
    [toast],
  );
  const handleConnect = useCallback(() => {
    if (usesKey) setKeyDialog(true);
    else connect(server.id);
  }, [connect, server.id, usesKey]);
  const handleCancel = useCallback(() => cancel(server.id), [cancel, server.id]);
  const handleDisconnect = useCallback(() => {
    if (!client) return;
    void run("disconnect", async () => {
      const payload = await mcpRequest(client, "mcp_manager.servers.disconnect.request", {
        id: server.id,
      });
      mcpHostStore(client).applyServer(payload.server);
    });
  }, [client, run, server.id]);
  const handleRestart = useCallback(() => {
    if (!client) return;
    void run("restart", async () => {
      const payload = await mcpRequest(client, "mcp_manager.servers.restart.request", {
        id: server.id,
      });
      mcpHostStore(client).applyServer(payload.server);
    });
  }, [client, run, server.id]);
  const handleRemove = useCallback(() => {
    if (!client) return;
    void run("remove", async () => {
      const confirmed = await confirmDialog({
        title: t("mcpManager.detail.removeTitle", { name: server.name }),
        message: t("mcpManager.detail.removeConfirm", { name: server.name }),
        confirmLabel: t("mcpManager.detail.remove"),
        destructive: true,
      });
      if (!confirmed) return;
      await mcpRequest(client, "mcp_manager.servers.remove.request", { id: server.id });
      mcpHostStore(client).reload();
      router.navigate(buildSettingsHostSectionRoute(serverId, "mcp-servers"));
    });
  }, [client, run, server.id, server.name, serverId, t]);
  const closeKeyDialog = useCallback(() => setKeyDialog(false), []);

  // A server installed by its URL has that URL as its source: show it once.
  const link = server.sourceUrl !== server.url ? server.sourceUrl : null;
  const runs = server.transport === "remote" ? server.url : server.command;
  return (
    <View style={[settingsStyles.card, styles.overview]}>
      <View style={[settingsStyles.row, styles.titleRow]}>
        <View style={styles.leading}>
          <ComposerTrackMark bucket={mcpStatusBucket(server.status)} />
        </View>
        <View style={styles.titleText}>
          <Text style={settingsStyles.rowTitle} testID="mcp-server-name">
            {server.name}
          </Text>
          <Text style={settingsStyles.rowHint} testID="mcp-server-status">
            {t(mcpStatusKey(server.status))}
            {server.lastError ? ` · ${server.lastError}` : ""}
          </Text>
        </View>
      </View>
      {link ? (
        <InfoRow label={t("mcpManager.detail.source")}>
          <ExternalLink href={link} label={link} />
        </InfoRow>
      ) : null}
      {server.version ? (
        <InfoRow label={t("mcpManager.detail.version")}>
          <Text style={styles.value}>{server.version}</Text>
        </InfoRow>
      ) : null}
      {runs ? (
        <InfoRow
          label={
            server.transport === "remote"
              ? t("mcpManager.install.url")
              : t("mcpManager.install.runs")
          }
        >
          <Text selectable style={styles.code} dataSet={CODE_SURFACE_DATASET}>
            {runs}
          </Text>
        </InfoRow>
      ) : null}
      <View style={[settingsStyles.row, settingsStyles.rowBorder, styles.actions]}>
        {signsIn && !server.auth.connected && !waiting ? (
          <Button size="sm" variant="default" onPress={handleConnect} testID="mcp-server-connect">
            {t("mcpManager.detail.connect")}
          </Button>
        ) : null}
        {waiting ? (
          <>
            <Text style={styles.muted}>{t("mcpManager.connect.waiting")}</Text>
            <Button size="sm" variant="ghost" onPress={handleCancel} testID="mcp-server-cancel">
              {t("mcpManager.connect.cancel")}
            </Button>
          </>
        ) : null}
        {signsIn && server.auth.connected ? (
          <Button
            size="sm"
            variant="secondary"
            disabled={busy !== null}
            onPress={handleDisconnect}
            testID="mcp-server-disconnect"
          >
            {t("mcpManager.detail.disconnect")}
          </Button>
        ) : null}
        <Button
          size="sm"
          variant="secondary"
          disabled={busy !== null}
          onPress={handleRestart}
          testID="mcp-server-restart"
        >
          {t("mcpManager.detail.restart")}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={busy !== null}
          onPress={handleRemove}
          testID="mcp-server-remove"
        >
          {t("mcpManager.detail.remove")}
        </Button>
      </View>
      {usesKey ? (
        <ApiKeyDialog
          serverId={serverId}
          mcpId={server.id}
          name={server.name}
          fields={server.auth.fields ?? []}
          visible={keyDialog}
          onClose={closeKeyDialog}
        />
      ) : null}
    </View>
  );
}

function InfoRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <View style={[settingsStyles.row, settingsStyles.rowBorder, styles.infoRow]}>
      <Text style={styles.infoLabel}>{label}</Text>
      <View style={styles.infoValue}>{children}</View>
    </View>
  );
}

function UseWhen({ serverId, server }: { serverId: string; server: McpServerSummary }) {
  const { t } = useTranslation();
  const toast = useToast();
  const client = useHostRuntimeClient(serverId);
  const [text, setText] = useState(server.useWhen);
  const [saving, setSaving] = useState(false);
  useEffect(() => setText(server.useWhen), [server.useWhen]);
  const save = useCallback(
    (useWhen: string | null) => {
      if (!client) return;
      setSaving(true);
      mcpRequest(client, "mcp_manager.servers.update.request", { id: server.id, useWhen })
        .then((payload) => mcpHostStore(client).applyServer(payload.server))
        .catch((error: unknown) => toast.error(errorText(error)))
        .finally(() => setSaving(false));
    },
    [client, server.id, toast],
  );
  const handleSave = useCallback(() => save(text.trim()), [save, text]);
  const handleReset = useCallback(() => save(null), [save]);
  const changed = text.trim() !== server.useWhen && text.trim().length > 0;
  return (
    <SettingsSection title={t("mcpManager.detail.useWhen")}>
      <View style={settingsStyles.card}>
        <View style={[settingsStyles.row, styles.column]}>
          <FormTextInput
            value={text}
            webControlled
            onChangeText={setText}
            multiline
            accessibilityLabel={t("mcpManager.detail.useWhen")}
            testID="mcp-server-use-when"
          />
          <Text style={settingsStyles.rowHint}>{t("mcpManager.detail.useWhenHint")}</Text>
          <View style={styles.buttons}>
            {server.useWhenEdited ? (
              <Button size="sm" variant="ghost" disabled={saving} onPress={handleReset}>
                {t("mcpManager.detail.reset")}
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="secondary"
              disabled={!changed || saving}
              onPress={handleSave}
              testID="mcp-server-use-when-save"
            >
              {t("mcpManager.detail.save")}
            </Button>
          </View>
        </View>
      </View>
    </SettingsSection>
  );
}

/** Tools, agents and logs come from `servers.get` / `servers.logs`, read again on each change. */
function DetailSections({ serverId, server }: { serverId: string; server: McpServerSummary }) {
  const client = useHostRuntimeClient(serverId);
  const [detail, setDetail] = useState<McpServerDetail | null>(null);
  const [logs, setLogs] = useState<McpLogLine[] | null>(null);
  const changeKey = `${server.status}|${server.toolCount}|${server.auth.connected}`;
  useEffect(() => {
    if (!client) return undefined;
    let cancelled = false;
    mcpRequest(client, "mcp_manager.servers.get.request", { id: server.id })
      .then((payload) => {
        if (!cancelled) setDetail(payload.server);
        return undefined;
      })
      .catch(() => undefined);
    mcpRequest(client, "mcp_manager.servers.logs.request", { id: server.id, limit: LOG_LIMIT })
      .then((payload) => {
        if (!cancelled) setLogs(payload.lines);
        return undefined;
      })
      .catch(() => {
        if (!cancelled) setLogs([]);
      });
    return () => {
      cancelled = true;
    };
  }, [changeKey, client, server.id]);
  return (
    <>
      <ToolsSection tools={detail?.tools ?? null} />
      <AgentsSection serverId={serverId} agentIds={server.agentIds} />
      <LogsSection lines={logs} />
    </>
  );
}

function ToolsSection({ tools }: { tools: McpTool[] | null }) {
  const { t } = useTranslation();
  return (
    <SettingsSection title={t("mcpManager.detail.tools")}>
      <View style={settingsStyles.card} testID="mcp-server-tools">
        {tools !== null && tools.length === 0 ? (
          <View style={settingsStyles.row}>
            <Text style={styles.muted}>{t("mcpManager.detail.noTools")}</Text>
          </View>
        ) : null}
        {(tools ?? []).map((tool, index) => (
          <View
            key={tool.name}
            style={[settingsStyles.row, index > 0 && settingsStyles.rowBorder, styles.column]}
            testID={`mcp-server-tool-${tool.name}`}
          >
            <View style={styles.toolHead}>
              <Text style={styles.toolName} dataSet={CODE_SURFACE_DATASET}>
                {tool.name}
              </Text>
              {toolHints(tool, t).map((hint) => (
                <Text key={hint} style={styles.hintChip}>
                  {hint}
                </Text>
              ))}
            </View>
            {tool.description ? (
              <Text style={settingsStyles.rowHint} numberOfLines={3}>
                {tool.description}
              </Text>
            ) : null}
          </View>
        ))}
      </View>
    </SettingsSection>
  );
}

function AgentsSection({ serverId, agentIds }: { serverId: string; agentIds: string[] }) {
  const { t } = useTranslation();
  return (
    <SettingsSection title={t("mcpManager.detail.agents")}>
      <View style={settingsStyles.card} testID="mcp-server-agents">
        {agentIds.length === 0 ? (
          <View style={settingsStyles.row}>
            <Text style={styles.muted}>{t("mcpManager.detail.noAgents")}</Text>
          </View>
        ) : null}
        {agentIds.map((agentId, index) => (
          <AgentRow key={agentId} serverId={serverId} agentId={agentId} isFirst={index === 0} />
        ))}
      </View>
    </SettingsSection>
  );
}

function AgentRow({
  serverId,
  agentId,
  isFirst,
}: {
  serverId: string;
  agentId: string;
  isFirst: boolean;
}) {
  const title = useSessionStore((state) => {
    const session = state.sessions[serverId];
    return (session?.agents.get(agentId) ?? session?.agentDetails.get(agentId))?.title ?? null;
  });
  const open = useCallback(() => navigateToAgent({ serverId, agentId }), [agentId, serverId]);
  const rowStyle = useCallback(
    ({ pressed, hovered }: PressableStateCallbackType & { hovered?: boolean }) => [
      settingsStyles.row,
      !isFirst && settingsStyles.rowBorder,
      hovered && styles.rowHovered,
      pressed && styles.rowPressed,
    ],
    [isFirst],
  );
  return (
    <Pressable
      style={rowStyle}
      onPress={open}
      accessibilityRole="button"
      testID={`mcp-server-agent-${agentId}`}
    >
      <Text style={settingsStyles.rowTitle} numberOfLines={1}>
        {title ?? agentId}
      </Text>
      <ThemedChevron size={16} uniProps={mutedColor} />
    </Pressable>
  );
}

function LogsSection({ lines }: { lines: McpLogLine[] | null }) {
  const { t } = useTranslation();
  const text = useMemo(() => (lines ?? []).map((line) => line.text).join("\n"), [lines]);
  return (
    <SettingsSection title={t("mcpManager.detail.logs")}>
      <View style={settingsStyles.card} testID="mcp-server-logs">
        <View style={settingsStyles.row}>
          {lines !== null && lines.length === 0 ? (
            <Text style={styles.muted}>{t("mcpManager.detail.noLogs")}</Text>
          ) : (
            <ScrollView style={styles.logScroll} nestedScrollEnabled>
              <Text selectable style={styles.code} dataSet={CODE_SURFACE_DATASET}>
                {text}
              </Text>
            </ScrollView>
          )}
        </View>
      </View>
    </SettingsSection>
  );
}

const ThemedChevron = withUnistyles(ChevronRight);
const mutedColor = (theme: Theme) => ({ color: theme.colors.foregroundMuted });

const styles = StyleSheet.create((theme) => ({
  rowHovered: { backgroundColor: theme.colors.surface2 },
  rowPressed: { backgroundColor: theme.colors.surface3 },
  // Sections below carry their own bottom margin (settings section rhythm).
  page: {},
  backButton: { alignSelf: "flex-start", paddingHorizontal: 0, marginBottom: theme.spacing[2] },
  overview: { marginBottom: theme.spacing[6] },
  muted: { fontSize: theme.fontSize.sm, color: theme.colors.foregroundMuted },
  titleRow: { justifyContent: "flex-start", alignItems: "center", gap: theme.spacing[3] },
  titleText: { flex: 1, minWidth: 0 },
  leading: { width: 16, height: 16, alignItems: "center", justifyContent: "center" },
  infoRow: { justifyContent: "flex-start", alignItems: "flex-start", gap: theme.spacing[3] },
  infoLabel: { width: 72, fontSize: theme.fontSize.sm, color: theme.colors.foregroundMuted },
  infoValue: { flex: 1, minWidth: 0 },
  value: { fontSize: theme.fontSize.sm, color: theme.colors.foreground },
  code: {
    fontFamily: theme.fontFamily.mono,
    fontSize: theme.fontSize.code,
    lineHeight: 18,
    color: theme.colors.foreground,
  },
  actions: {
    justifyContent: "flex-start",
    flexWrap: "wrap",
    alignItems: "center",
    gap: theme.spacing[2],
  },
  column: { flexDirection: "column", alignItems: "stretch", gap: theme.spacing[2] },
  buttons: { flexDirection: "row", justifyContent: "flex-end", gap: theme.spacing[2] },
  toolHead: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: theme.spacing[2] },
  toolName: {
    fontFamily: theme.fontFamily.mono,
    fontSize: theme.fontSize.sm,
    color: theme.colors.foreground,
  },
  hintChip: {
    fontSize: theme.fontSize.xs,
    color: theme.colors.foregroundMuted,
    backgroundColor: theme.colors.surface2,
    borderRadius: theme.borderRadius.full,
    paddingHorizontal: theme.spacing[2],
    paddingVertical: 2,
  },
  logScroll: { maxHeight: 240, flex: 1 },
}));
