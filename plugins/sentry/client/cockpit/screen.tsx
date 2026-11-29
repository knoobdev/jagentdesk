import { useCallback, useMemo } from "react";
import { ScrollView, Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { Bug } from "lucide-react-native";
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
  type Href,
  type Theme,
} from "../../../../packages/app/src/plugins/builtin/host-api";
import { AlertsSection } from "./alerts";
import type { CockpitContext } from "./context";
import { ConnectionPicker, PageFilters, PageFiltersSheetButton } from "./controls";
import { CronsSection } from "./crons";
import { DashboardsSection } from "./dashboards";
import { IssuesSection } from "./issues";
import { resolveRange } from "./model";
import { SECTION_ICONS } from "./panel";
import { useActiveConnection, useEnvironments, useProjects } from "./queries";
import { ReleasesSection } from "./releases";
import { ReplaysSection } from "./replays";
import { useCockpitView } from "./store";
import { TracesSection } from "./traces";
import { EmptyText, LoadingState } from "./ui";

/**
 * The Sentry cockpit (spec 44.3). The left column picks the connection, organization and section;
 * the page header holds Sentry's page filters (projects, environment, date range) once.
 */
export function SentryScreen({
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
  const supported = useHostFeature(serverId, "sentry");
  const view = useCockpitView(serverId);
  const { connections, connection, organization, loading } = useActiveConnection(serverId);
  const usable = connection && organization ? connection : null;
  const projects = useProjects(serverId, usable?.id ?? null);
  const environments = useEnvironments(serverId, usable?.id ?? null);
  const openSettings = useCallback(
    () => router.navigate(buildSettingsHostSectionRoute(serverId, "plugins") as Href),
    [serverId],
  );
  const range = useMemo(
    () => resolveRange(view.range, view.anchor_ms),
    [view.anchor_ms, view.range],
  );
  const ctx = useMemo<CockpitContext | null>(
    () =>
      usable && organization
        ? {
            serverId,
            connection: usable,
            connectionId: usable.id,
            organization,
            projects: view.projects,
            environment: view.environment,
            range,
            timeRange: view.range,
            compact,
            focused,
          }
        : null,
    [
      compact,
      focused,
      organization,
      range,
      serverId,
      usable,
      view.environment,
      view.projects,
      view.range,
    ],
  );
  const projectList = useMemo(() => projects.data ?? [], [projects.data]);
  const envList = useMemo(() => environments.data ?? [], [environments.data]);
  const actions = useMemo(() => {
    if (!supported || !ctx) return null;
    return compact ? (
      <PageFiltersSheetButton serverId={serverId} projects={projectList} environments={envList} />
    ) : (
      <PageFilters serverId={serverId} projects={projectList} environments={envList} />
    );
  }, [compact, ctx, envList, projectList, serverId, supported]);
  const sectionTitle = useMemo(
    () =>
      compact ? (
        <Text style={styles.sectionTitle} testID="sentry-section-title">
          {t(`sentryCockpit.sections.${view.section}`)}
        </Text>
      ) : null,
    [compact, t, view.section],
  );

  return (
    <View style={styles.root} testID="sentry-screen">
      <PageHeader
        icon={compact ? SECTION_ICONS[view.section] : Bug}
        title={t("sentryCockpit.title")}
        description={t("sentryCockpit.description")}
        actions={actions}
        tabs={sectionTitle}
      />
      {hostConnected ? null : (
        <View style={[styles.notice, gutter ?? styles.compactGutter]}>
          <Alert variant="warning" title={t("sentryCockpit.offline")} />
        </View>
      )}
      {ctx ? (
        <View style={[styles.body, gutter ?? styles.compactGutter]}>
          {compact && connection ? (
            <ConnectionPicker
              serverId={serverId}
              connections={connections}
              connection={connection}
            />
          ) : null}
          <ConnectionBanner
            status={ctx.connection.status}
            lastError={ctx.connection.lastError}
            onOpenSettings={openSettings}
          />
          <Section ctx={ctx} />
        </View>
      ) : (
        <ScrollView contentContainerStyle={[styles.scroll, gutter ?? styles.compactGutter]}>
          <EmptyBody
            supported={supported}
            loading={loading && connections.length === 0}
            onConnect={openSettings}
          />
        </ScrollView>
      )}
    </View>
  );
}

function EmptyBody({
  supported,
  loading,
  onConnect,
}: {
  supported: boolean;
  loading: boolean;
  onConnect: () => void;
}) {
  const { t } = useTranslation();
  if (!supported)
    return <EmptyText text={t("sentryCockpit.updateHost")} testID="sentry-unsupported" />;
  if (loading) return <LoadingState />;
  return (
    <View style={styles.empty} testID="sentry-no-connection">
      <Text style={styles.emptyTitle}>{t("sentryCockpit.noConnection.title")}</Text>
      <Text style={styles.emptyBody}>{t("sentryCockpit.noConnection.body")}</Text>
      <Button variant="default" onPress={onConnect} testID="sentry-connect">
        {t("sentryCockpit.noConnection.connect")}
      </Button>
    </View>
  );
}

function Section({ ctx }: { ctx: CockpitContext }) {
  const view = useCockpitView(ctx.serverId);
  // Remount a section when the connection or organization changes so its local state starts fresh.
  const key = `${ctx.connectionId}:${ctx.organization}:${view.section}`;
  switch (view.section) {
    case "issues":
      return <IssuesSection key={key} ctx={ctx} />;
    case "traces":
      return <TracesSection key={key} ctx={ctx} />;
    case "releases":
      return <ReleasesSection key={key} ctx={ctx} />;
    case "alerts":
      return <AlertsSection key={key} ctx={ctx} />;
    case "crons":
      return <CronsSection key={key} ctx={ctx} />;
    case "dashboards":
      return <DashboardsSection key={key} ctx={ctx} />;
    case "replays":
      return <ReplaysSection key={key} ctx={ctx} />;
  }
}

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
    <View testID={`sentry-banner-${status}`}>
      <Alert
        variant={signIn || status === "unauthorized" ? "warning" : "error"}
        title={t(`sentryCockpit.banner.${known ? status : "generic"}`)}
        description={lastError ?? undefined}
      >
        <Button
          size="sm"
          variant="outline"
          onPress={onOpenSettings}
          testID="sentry-banner-settings"
        >
          {signIn ? t("sentryCockpit.signInAgain") : t("sentryCockpit.openSettings")}
        </Button>
      </Alert>
    </View>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  root: { flex: 1, backgroundColor: theme.colors.surface0 },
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
