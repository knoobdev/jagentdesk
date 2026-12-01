import { useCallback, useMemo, useState } from "react";
import { Pressable, Text, View, type PressableStateCallbackType } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { ChevronRight } from "lucide-react-native";
import type {
  McpInstallCard,
  McpServerSummary,
} from "@jagentdesk/protocol/mcp-manager/rpc-schemas";
import {
  AdaptiveModalSheet,
  Alert,
  Button,
  ChatActionCard,
  ChatCardButton,
  ComposerTrackMark,
  Field,
  FormTextInput,
  buildSettingsHostSectionItemRoute,
  router,
  settingsStyles,
  useHostRuntimeClient,
  type BuiltinHostSettingsPageProps,
  type Theme,
} from "../../../packages/app/src/plugins/builtin/host-api";
import { McpServerDetailPage } from "./detail-page";
import { useMcpServers } from "./hooks";
import { McpInstallCardBody } from "./install-card";
import { isUpdateCard, sourceLabel } from "./model";
import { mcpStatusBucket, mcpStatusKey } from "./status";
import { errorText, mcpHostStore, mcpRequest } from "./store";

// Settings → host → MCP servers (spec 46.6): every server installed on the host — name, source,
// version, status, how many agents use it — and "Add MCP server". A row opens its own page.

export function McpServersSettingsPage({ serverId, itemId }: BuiltinHostSettingsPageProps) {
  if (itemId) return <McpServerDetailPage serverId={serverId} id={itemId} />;
  return <McpServersList serverId={serverId} />;
}

function McpServersList({ serverId }: { serverId: string }) {
  const { t } = useTranslation();
  const { servers, error } = useMcpServers(serverId);
  const [adding, setAdding] = useState(false);
  const openAdd = useCallback(() => setAdding(true), []);
  const closeAdd = useCallback(() => setAdding(false), []);
  return (
    // The page header already says "MCP servers"; the card sits under it untitled, like Projects.
    <View testID="mcp-servers-settings">
      {error ? <Alert variant="error" title={error} testID="mcp-servers-error" /> : null}
      <View style={settingsStyles.card} testID="mcp-servers-list">
        {servers !== null && servers.length === 0 ? (
          <View style={settingsStyles.row}>
            <Text style={styles.hint} testID="mcp-servers-empty">
              {t("mcpManager.settings.empty")}
            </Text>
          </View>
        ) : null}
        {(servers ?? []).map((server, index) => (
          <McpServerRow
            key={server.id}
            serverId={serverId}
            server={server}
            isFirst={index === 0 && servers !== null && servers.length > 0}
          />
        ))}
        <View
          style={[
            settingsStyles.row,
            servers && servers.length > 0 ? settingsStyles.rowBorder : null,
          ]}
        >
          <Button size="sm" variant="secondary" onPress={openAdd} testID="mcp-servers-add">
            {t("mcpManager.settings.add")}
          </Button>
        </View>
      </View>
      {adding ? <AddMcpServerSheet serverId={serverId} onClose={closeAdd} /> : null}
    </View>
  );
}

function McpServerRow({
  serverId,
  server,
  isFirst,
}: {
  serverId: string;
  server: McpServerSummary;
  isFirst: boolean;
}) {
  const { t } = useTranslation();
  const open = useCallback(() => {
    router.navigate(buildSettingsHostSectionItemRoute(serverId, "mcp-servers", server.id));
  }, [server.id, serverId]);
  const rowStyle = useCallback(
    ({ pressed, hovered }: PressableStateCallbackType & { hovered?: boolean }) => [
      settingsStyles.row,
      !isFirst && settingsStyles.rowBorder,
      styles.row,
      hovered && styles.rowHovered,
      pressed && styles.rowPressed,
    ],
    [isFirst],
  );
  const facts = [
    sourceLabel(server),
    server.version,
    server.agentIds.length > 0
      ? t("mcpManager.settings.agents", { count: server.agentIds.length })
      : t("mcpManager.settings.noAgents"),
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <Pressable
      style={rowStyle}
      onPress={open}
      accessibilityRole="button"
      accessibilityLabel={server.name}
      testID={`mcp-server-row-${server.id}`}
    >
      <View style={styles.rowMain}>
        <View style={styles.leading}>
          <ComposerTrackMark bucket={mcpStatusBucket(server.status)} />
        </View>
        <View style={styles.rowText}>
          <Text style={settingsStyles.rowTitle} numberOfLines={1}>
            {server.name}
          </Text>
          <Text style={settingsStyles.rowHint} numberOfLines={1}>
            {facts}
          </Text>
        </View>
        <Text style={styles.status}>{t(mcpStatusKey(server.status))}</Text>
      </View>
      <ThemedChevron size={16} uniProps={muted} />
    </Pressable>
  );
}

type AddStep =
  | { kind: "input" }
  | { kind: "card"; token: string; card: McpInstallCard }
  | { kind: "installing"; token: string; card: McpInstallCard };

/** "Add MCP server": a link, command or URL → the same approval card agents get (spec 46.3). */
function AddMcpServerSheet({ serverId, onClose }: { serverId: string; onClose: () => void }) {
  const { t } = useTranslation();
  const client = useHostRuntimeClient(serverId);
  const [input, setInput] = useState("");
  const [step, setStep] = useState<AddStep>({ kind: "input" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const resolve = useCallback(async () => {
    if (!client) return;
    setBusy(true);
    setError(null);
    try {
      const payload = await mcpRequest(client, "mcp_manager.install.resolve.request", {
        input: input.trim(),
      });
      if (payload.installed) {
        // Installed once per host: the same source and version opens the installed server.
        mcpHostStore(client).applyServer(payload.installed);
        onClose();
        router.navigate(
          buildSettingsHostSectionItemRoute(serverId, "mcp-servers", payload.installed.id),
        );
        return;
      }
      if (!payload.token || !payload.card) throw new Error(t("mcpManager.settings.notFound"));
      setStep({ kind: "card", token: payload.token, card: payload.card });
    } catch (caught) {
      setError(errorText(caught));
    } finally {
      setBusy(false);
    }
  }, [client, input, onClose, serverId, t]);

  const install = useCallback(async () => {
    if (!client || step.kind !== "card") return;
    setStep({ kind: "installing", token: step.token, card: step.card });
    setError(null);
    try {
      const payload = await mcpRequest(client, "mcp_manager.install.confirm.request", {
        token: step.token,
      });
      mcpHostStore(client).applyServer(payload.server);
      onClose();
      if (payload.server)
        router.navigate(
          buildSettingsHostSectionItemRoute(serverId, "mcp-servers", payload.server.id),
        );
    } catch (caught) {
      setError(errorText(caught));
      setStep({ kind: "card", token: step.token, card: step.card });
    }
  }, [client, onClose, serverId, step]);

  const cancel = useCallback(() => {
    if (client && step.kind === "card")
      void mcpRequest(client, "mcp_manager.install.cancel.request", { token: step.token }).catch(
        () => undefined,
      );
    onClose();
  }, [client, onClose, step]);

  const handleResolve = useCallback(() => void resolve(), [resolve]);
  const handleInstall = useCallback(() => void install(), [install]);
  const header = useMemo(() => ({ title: t("mcpManager.settings.add") }), [t]);
  const footer = useMemo(
    () =>
      step.kind === "input" ? (
        <View style={styles.footer}>
          <Button variant="ghost" size="sm" onPress={onClose}>
            {t("mcpManager.install.cancel")}
          </Button>
          <Button
            variant="default"
            size="sm"
            onPress={handleResolve}
            disabled={!client || busy || input.trim().length === 0}
            testID="mcp-add-continue"
          >
            {t("mcpManager.settings.addContinue")}
          </Button>
        </View>
      ) : null,
    [busy, client, handleResolve, input, onClose, step.kind, t],
  );

  return (
    <AdaptiveModalSheet
      visible
      onClose={cancel}
      header={header}
      footer={footer}
      desktopMaxWidth={560}
      testID="mcp-add-sheet"
    >
      {step.kind === "input" ? (
        <Field
          label={t("mcpManager.settings.addLabel")}
          hint={t("mcpManager.settings.addHint")}
          error={error}
        >
          <FormTextInput
            value={input}
            webControlled
            onChangeText={setInput}
            autoFocus
            autoCapitalize="none"
            autoCorrect={false}
            onSubmitEditing={handleResolve}
            testID="mcp-add-input"
          />
        </Field>
      ) : (
        <ChatActionCard
          title={
            isUpdateCard(step.card)
              ? t("mcpManager.install.updateTitle", {
                  name: step.card.name,
                  version: step.card.version,
                })
              : t("mcpManager.install.title", { name: step.card.name })
          }
          testID="mcp-add-card"
          actions={
            <>
              <ChatCardButton
                label={
                  isUpdateCard(step.card)
                    ? t("mcpManager.install.update")
                    : t("mcpManager.install.install")
                }
                icon="check"
                primary
                loading={step.kind === "installing"}
                onPress={handleInstall}
                testID="mcp-add-install"
              />
              <ChatCardButton
                label={t("mcpManager.install.cancel")}
                icon="x"
                disabled={step.kind === "installing"}
                onPress={cancel}
                testID="mcp-add-cancel"
              />
            </>
          }
        >
          <McpInstallCardBody card={step.card} />
          {error ? <Text style={styles.error}>{error}</Text> : null}
        </ChatActionCard>
      )}
    </AdaptiveModalSheet>
  );
}

const ThemedChevron = withUnistyles(ChevronRight);
const muted = (theme: Theme) => ({ color: theme.colors.foregroundMuted });

const styles = StyleSheet.create((theme) => ({
  hint: { fontSize: theme.fontSize.sm, color: theme.colors.foregroundMuted, flexShrink: 1 },
  row: { gap: theme.spacing[3] },
  rowMain: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[3],
  },
  rowText: { flex: 1, minWidth: 0 },
  rowHovered: { backgroundColor: theme.colors.surface2 },
  rowPressed: { backgroundColor: theme.colors.surface3 },
  leading: { width: 16, height: 16, alignItems: "center", justifyContent: "center" },
  status: { fontSize: theme.fontSize.sm, color: theme.colors.foregroundMuted },
  footer: { flexDirection: "row", justifyContent: "flex-end", gap: theme.spacing[2] },
  error: { fontSize: theme.fontSize.sm, color: theme.colors.statusDanger },
}));
