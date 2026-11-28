import { useCallback, useMemo } from "react";
import { ScrollView, Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { Activity, RefreshCw } from "lucide-react-native";
import {
  Alert,
  Button,
  PageHeader,
  Switch,
  buildSettingsHostSectionRoute,
  router,
  useGumloopPageGutterStyle,
  useHostFeature,
  useHostRuntimeIsConnected,
  useIsCompactFormFactor,
  type Href,
  type Theme,
} from "../../../../packages/app/src/plugins/builtin/host-api";
import { AlertsSection } from "./alerts";
import type { CockpitContext } from "./context";
import { ConnectionPicker, TimeRangePicker, rangeLabelKey } from "./controls";
import { DashboardsSection } from "./dashboards";
import { useActiveConnection, useAutoRefresh, useRange } from "./data";
import { ExceptionsSection } from "./exceptions";
import { LogsSection } from "./logs";
import { MetricsSection } from "./metrics";
import { stepForRange } from "./model";
import { SECTION_ICONS } from "./panel";
import { ServicesSection } from "./services";
import { useCockpitActions, useCockpitView } from "./store";
import { TracesSection } from "./traces";
import { EmptyText, LoadingState } from "./ui";

/** The SigNoz cockpit (spec 43.3). The left column picks connection, section and window. */
export function SignozScreen({
  serverId,
  focused = true,
}: {
  serverId: string;
  focused?: boolean;
}) {
  const { t } = useTranslation();
  const compact = useIsCompactFormFactor();
  const gutter = useGumloopPageGutterStyle();
  const hostConnected = useHostRuntimeIsConnected(serverId);
  const supported = useHostFeature(serverId, "signoz");
  const view = useCockpitView(serverId);
  const { refresh, setAutoRefresh } = useCockpitActions(serverId);
  const { connections, connection, loading } = useActiveConnection(serverId);
  const range = useRange(serverId);
  useAutoRefresh(serverId, focused && Boolean(connection));
  const openSettings = useCallback(
    () => router.navigate(buildSettingsHostSectionRoute(serverId, "plugins") as Href),
    [serverId],
  );

  const ctx = useMemo<CockpitContext | null>(
    () =>
      connection
        ? {
            serverId,
            connection,
            connectionId: connection.id,
            range,
            rangeLabel: t(rangeLabelKey(view.range)),
            step_s: stepForRange(range),
            compact,
            focused,
          }
        : null,
    [compact, connection, focused, range, serverId, t, view.range],
  );

  const toolbar = useMemo(
    () => (
      <View style={styles.toolbar}>
        {compact ? (
          <Text style={styles.sectionTitle} testID="signoz-section-title">
            {t(`signozCockpit.sections.${view.section}`)}
          </Text>
        ) : null}
        <TimeRangePicker serverId={serverId} />
        <View style={styles.autoRefresh}>
          <Switch
            value={view.autoRefresh}
            onValueChange={setAutoRefresh}
            accessibilityLabel={t("signozCockpit.autoRefresh")}
            testID="signoz-auto-refresh"
          />
          <Text style={styles.autoRefreshText}>{t("signozCockpit.autoRefresh")}</Text>
        </View>
        <Button
          size="sm"
          variant="secondary"
          leftIcon={RefreshCw}
          onPress={refresh}
          testID="signoz-refresh"
        >
          {compact ? null : t("signozCockpit.refresh")}
        </Button>
      </View>
    ),
    [compact, refresh, serverId, setAutoRefresh, t, view.autoRefresh, view.section],
  );

  let body: React.ReactNode;
  if (!supported) {
    body = <EmptyText text={t("signozCockpit.updateHost")} testID="signoz-unsupported" />;
  } else if (loading && connections.length === 0) {
    body = <LoadingState />;
  } else if (!ctx) {
    body = (
      <View style={styles.empty} testID="signoz-no-connection">
        <Text style={styles.emptyTitle}>{t("signozCockpit.noConnection.title")}</Text>
        <Text style={styles.emptyBody}>{t("signozCockpit.noConnection.body")}</Text>
        <Button variant="default" onPress={openSettings} testID="signoz-connect">
          {t("signoz.settings.add")}
        </Button>
      </View>
    );
  } else {
    body = (
      <>
        {compact ? (
          <ConnectionPicker
            serverId={serverId}
            connections={connections}
            connection={ctx.connection}
          />
        ) : null}
        <ConnectionBanner
          status={ctx.connection.status}
          onOpenSettings={openSettings}
          lastError={ctx.connection.lastError}
        />
        <Section ctx={ctx} />
      </>
    );
  }

  return (
    <View style={styles.root} testID="signoz-screen">
      <PageHeader
        icon={compact ? SECTION_ICONS[view.section] : Activity}
        title={t("signozCockpit.title")}
        description={t("signozCockpit.description")}
        tabs={supported && connection ? toolbar : null}
      />
      <ScrollView
        contentContainerStyle={[styles.content, gutter]}
        keyboardShouldPersistTaps="handled"
      >
        {hostConnected ? null : <Alert variant="warning" title={t("signozCockpit.offline")} />}
        {body}
      </ScrollView>
    </View>
  );
}

function Section({ ctx }: { ctx: CockpitContext }) {
  const view = useCockpitView(ctx.serverId);
  // Remount a section when the connection changes so its local filters start fresh.
  const key = `${ctx.connectionId}:${view.section}`;
  switch (view.section) {
    case "services":
      return <ServicesSection key={key} ctx={ctx} service={view.service} />;
    case "traces":
      return <TracesSection key={key} ctx={ctx} traceId={view.traceId} />;
    case "logs":
      return <LogsSection key={key} ctx={ctx} />;
    case "metrics":
      return <MetricsSection key={key} ctx={ctx} />;
    case "dashboards":
      return <DashboardsSection key={key} ctx={ctx} dashboardId={view.dashboardId} />;
    case "alerts":
      return <AlertsSection key={key} ctx={ctx} ruleId={view.alertRuleId} />;
    case "exceptions":
      return <ExceptionsSection key={key} ctx={ctx} exception={view.exception} />;
  }
}

/** A connection that cannot answer says why, with the way to fix it in Settings. */
function ConnectionBanner({
  status,
  lastError,
  onOpenSettings,
}: {
  status: string;
  lastError: string | null;
  onOpenSettings: () => void;
}) {
  const { t } = useTranslation();
  if (status === "connected" || status === "checking") return null;
  const signIn = status === "sign_in_again";
  return (
    <View testID={`signoz-banner-${status}`}>
      <Alert
        variant={signIn || status === "unauthorized" ? "warning" : "error"}
        title={t(
          `signozCockpit.banner.${signIn || status === "unauthorized" || status === "unreachable" ? status : "generic"}`,
        )}
        description={lastError ?? undefined}
      >
        <Button
          size="sm"
          variant="outline"
          onPress={onOpenSettings}
          testID="signoz-banner-settings"
        >
          {signIn ? t("signozCockpit.signInAgain") : t("signozCockpit.openSettings")}
        </Button>
      </Alert>
    </View>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  root: { flex: 1, backgroundColor: theme.colors.surface0 },
  content: {
    paddingTop: theme.spacing[4],
    paddingBottom: theme.spacing[8],
    paddingHorizontal: theme.spacing[4],
    gap: theme.spacing[4],
  },
  toolbar: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: theme.spacing[3] },
  sectionTitle: {
    fontSize: 16,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
    marginRight: "auto",
  },
  autoRefresh: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2] },
  autoRefreshText: { fontSize: 13, color: theme.colors.foregroundMuted },
  empty: { alignItems: "center", gap: theme.spacing[3], paddingVertical: theme.spacing[12] },
  emptyTitle: {
    fontSize: 16,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
  },
  emptyBody: {
    fontSize: 14,
    color: theme.colors.foregroundMuted,
    textAlign: "center",
    maxWidth: 420,
  },
}));
