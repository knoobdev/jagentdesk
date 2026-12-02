import { useCallback, useMemo, type ReactNode } from "react";
import { ScrollView, Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { Activity } from "lucide-react-native";
import {
  Alert,
  Button,
  PageHeader,
  buildSettingsHostSectionRoute,
  router,
  useGumloopPageGutterStyle,
  useHostFeature,
  useHostRuntimeIsConnected,
  useIsCompactFormFactor,
  useSurfaceInView,
  type Href,
  type Theme,
} from "../../../../packages/app/src/plugins/builtin/host-api";
import { AlertsSection } from "./alerts";
import type { CockpitContext } from "./context";
import { ConnectionPicker, RefreshControl, TimeRangePicker, rangeLabelKey } from "./controls";
import { DashboardsSection } from "./dashboards";
import { useActiveConnection, useAutoRefresh, useRange } from "./data";
import { ExceptionsSection } from "./exceptions";
import { LogsSection } from "./logs";
import { MetricsSection } from "./metrics";
import { stepForRange } from "./model";
import { SECTION_ICONS } from "./panel";
import { ServicesSection } from "./services";
import { useCockpitView } from "./store";
import { TracesSection } from "./traces";
import { EmptyText, LoadingState } from "./ui";

/**
 * The SigNoz cockpit (spec 43.3). The left column picks the connection and the section; the page
 * header holds the one time-range control and refresh, like SigNoz's own top bar.
 */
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
  const { connections, connection, loading } = useActiveConnection(serverId);
  const range = useRange(serverId);
  // Spec 47.1: no auto refresh while the cockpit is off view or the window hidden.
  const inView = useSurfaceInView();
  useAutoRefresh(serverId, focused && inView && Boolean(connection));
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
  const actions = useMemo(
    () =>
      supported && connection ? (
        <View style={styles.actions}>
          <TimeRangePicker serverId={serverId} compact={compact} />
          <RefreshControl serverId={serverId} />
        </View>
      ) : null,
    [compact, connection, serverId, supported],
  );
  const sectionTitle = useMemo(
    () =>
      compact ? (
        <Text style={styles.sectionTitle} testID="signoz-section-title">
          {t(`signozCockpit.sections.${view.section}`)}
        </Text>
      ) : null,
    [compact, t, view.section],
  );

  let body: ReactNode;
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
  }

  return (
    <View style={styles.root} testID="signoz-screen">
      <PageHeader
        icon={compact ? SECTION_ICONS[view.section] : Activity}
        title={t("signozCockpit.title")}
        description={t("signozCockpit.description")}
        actions={actions}
        tabs={sectionTitle}
      />
      {hostConnected ? null : (
        <View style={[styles.notice, gutter ?? styles.compactGutter]}>
          <Alert variant="warning" title={t("signozCockpit.offline")} />
        </View>
      )}
      {ctx ? (
        <View style={[styles.body, gutter ?? styles.compactGutter]}>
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
        </View>
      ) : (
        <ScrollView contentContainerStyle={[styles.scroll, gutter ?? styles.compactGutter]}>
          {body}
        </ScrollView>
      )}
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
  const known = signIn || status === "unauthorized" || status === "unreachable";
  return (
    <View testID={`signoz-banner-${status}`}>
      <Alert
        variant={signIn || status === "unauthorized" ? "warning" : "error"}
        title={t(`signozCockpit.banner.${known ? status : "generic"}`)}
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
  actions: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2] },
  body: {
    flex: 1,
    minHeight: 0,
    gap: theme.spacing[3],
    paddingTop: theme.spacing[2],
    paddingBottom: theme.spacing[4],
  },
  notice: { paddingTop: theme.spacing[2] },
  compactGutter: { paddingHorizontal: theme.spacing[4] },
  scroll: { paddingTop: theme.spacing[4], paddingBottom: theme.spacing[8] },
  sectionTitle: {
    fontSize: 16,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
  },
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
