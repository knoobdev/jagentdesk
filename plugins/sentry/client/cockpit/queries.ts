import { useCallback, useMemo, useState } from "react";
import { useHostRuntimeClient } from "../../../../packages/app/src/plugins/builtin/host-api";
import * as adapt from "./adapt";
import type { CockpitConnection, CockpitContext } from "./context";
import { pageFilter, SentryRequestError, useSentry, type SentryLoad } from "./data";
import type { IssueSort } from "./model";
import { useCockpitView } from "./store";
import type {
  AlertHistoryEntry,
  AlertIncident,
  AlertRuleRow,
  CheckIn,
  DashboardDetail,
  DashboardRow,
  IssueEventRow,
  MonitorRow,
  ReleaseCommit,
  ReleaseRow,
  ReplayRow,
  SentryEvent,
  SentryIssue,
  SentryProjectRef,
  SpanSeries,
  TagDistribution,
  TraceRow,
  WidgetResult,
} from "./types";

// One hook per thing a page draws, on the `sentry.*` RPCs (docs/sentry.md → "RPC contract").

// ── connection ──────────────────────────────────────────────────────────

export interface ActiveConnection {
  connections: CockpitConnection[];
  connection: CockpitConnection | null;
  organization: string | null;
  loading: boolean;
}

/** The connection the cockpit reads: the one picked in the left column, else the Default. */
export function useActiveConnection(serverId: string): ActiveConnection {
  const { connectionId } = useCockpitView(serverId);
  const load = useSentry(serverId, "sentry.connections.list.request", {}, (payload) => ({
    connections: payload.connections.map(adapt.connection),
    defaultId: payload.defaultId,
  }));
  const connections = useMemo(() => load.data?.connections ?? [], [load.data]);
  const defaultId = load.data?.defaultId ?? null;
  const connection = useMemo(
    () =>
      connections.find((entry) => entry.id === connectionId) ??
      connections.find((entry) => entry.id === defaultId) ??
      connections[0] ??
      null,
    [connectionId, connections, defaultId],
  );
  return {
    connections,
    connection,
    organization: connection?.organization || null,
    loading: load.loading,
  };
}

export function useProjects(
  serverId: string,
  connectionId: string | null,
): SentryLoad<SentryProjectRef[]> {
  return useSentry(
    serverId,
    "sentry.projects.list.request",
    connectionId ? { connectionId } : null,
    (payload) =>
      payload.projects
        .filter((project) => project.isMember || project.hasAccess)
        .map((project) => ({
          id: project.id,
          slug: project.slug,
          name: project.name,
          platform: project.platform,
        })),
  );
}

export function useEnvironments(
  serverId: string,
  connectionId: string | null,
): SentryLoad<string[]> {
  return useSentry(
    serverId,
    "sentry.environments.list.request",
    connectionId ? { connectionId } : null,
    (payload) => payload.environments,
  );
}

// ── issues ──────────────────────────────────────────────────────────────

export interface IssuePage {
  issues: SentryIssue[];
  nextCursor: string | null;
}

export function useIssues(
  ctx: CockpitContext,
  query: string,
  sort: IssueSort,
  cursor: string | null,
  statsPeriod: "24h" | "14d",
): SentryLoad<IssuePage> {
  const params = useMemo(
    () => ({
      ...pageFilter(ctx),
      query,
      sort,
      groupStatsPeriod: statsPeriod,
      limit: 25,
      ...(cursor ? { cursor } : {}),
    }),
    [ctx, cursor, query, sort, statsPeriod],
  );
  return useSentry(ctx.serverId, "sentry.issues.list.request", params, (payload) => ({
    issues: payload.issues.map(adapt.issue),
    nextCursor: payload.nextCursor,
  }));
}

/** Counts behind the stream tabs (Sentry's `issues-count`). */
export function useIssueCounts(
  ctx: CockpitContext,
  queries: readonly string[],
): SentryLoad<Record<string, number>> {
  const params = useMemo(() => ({ ...pageFilter(ctx), queries: [...queries] }), [ctx, queries]);
  return useSentry(
    ctx.serverId,
    "sentry.issues.count.request",
    params,
    (payload) => payload.counts,
  );
}

export function useIssue(ctx: CockpitContext, issueId: string): SentryLoad<adapt.IssueDetailView> {
  const params = useMemo(
    () => ({ connectionId: ctx.connectionId, issueId }),
    [ctx.connectionId, issueId],
  );
  return useSentry(ctx.serverId, "sentry.issue.get.request", params, (payload) => {
    if (!payload.issue) throw new SentryRequestError("Issue not found", "not_found");
    return adapt.issueDetail(payload.issue);
  });
}

/** `eventId` null → the issue's latest event. */
export function useIssueEvent(
  ctx: CockpitContext,
  issueId: string,
  eventId: string | null,
): SentryLoad<SentryEvent> {
  const params = useMemo(
    () => ({
      connectionId: ctx.connectionId,
      issueId,
      ...(eventId ? { eventId } : {}),
      ...(ctx.environment ? { environments: [ctx.environment] } : {}),
    }),
    [ctx.connectionId, ctx.environment, eventId, issueId],
  );
  return useSentry(ctx.serverId, "sentry.event.get.request", params, (payload) => {
    if (!payload.event) throw new SentryRequestError("Event not found", "not_found");
    return adapt.event(payload.event);
  });
}

export function useIssueTags(ctx: CockpitContext, issueId: string): SentryLoad<TagDistribution[]> {
  const params = useMemo(
    () => ({
      connectionId: ctx.connectionId,
      issueId,
      ...(ctx.environment ? { environments: [ctx.environment] } : {}),
    }),
    [ctx.connectionId, ctx.environment, issueId],
  );
  return useSentry(ctx.serverId, "sentry.issue.tags.request", params, (payload) =>
    payload.tags.map(adapt.tag),
  );
}

export function useIssueEvents(ctx: CockpitContext, issueId: string): SentryLoad<IssueEventRow[]> {
  const params = useMemo(() => {
    const filter = pageFilter(ctx);
    return {
      connectionId: filter.connectionId,
      issueId,
      environments: filter.environments,
      statsPeriod: filter.statsPeriod,
      start_ms: filter.start_ms,
      end_ms: filter.end_ms,
    };
  }, [ctx, issueId]);
  return useSentry(ctx.serverId, "sentry.issue.events.request", params, (payload) =>
    payload.events.map(adapt.eventRow),
  );
}

// ── traces ──────────────────────────────────────────────────────────────

export function useTraces(ctx: CockpitContext, query: string): SentryLoad<TraceRow[]> {
  const params = useMemo(() => ({ ...pageFilter(ctx), query, limit: 50 }), [ctx, query]);
  return useSentry(ctx.serverId, "sentry.traces.list.request", params, (payload) =>
    payload.traces.map(adapt.traceRow),
  );
}

export function useSpanSeries(
  ctx: CockpitContext,
  query: string,
  yAxis: string,
  interval: string,
): SentryLoad<SpanSeries[]> {
  const params = useMemo(
    () => ({ ...pageFilter(ctx), dataset: "spans", yAxis: [yAxis], query, interval }),
    [ctx, interval, query, yAxis],
  );
  return useSentry(ctx.serverId, "sentry.explore.stats.request", params, (payload) =>
    adapt.series(payload.series),
  );
}

export function useTrace(ctx: CockpitContext, traceId: string): SentryLoad<adapt.TraceDetailView> {
  const params = useMemo(() => {
    const filter = pageFilter(ctx);
    return {
      connectionId: ctx.connectionId,
      traceId,
      ...(filter.statsPeriod
        ? { statsPeriod: filter.statsPeriod }
        : { timestamp_ms: ctx.range.end_ms }),
    };
  }, [ctx, traceId]);
  return useSentry(ctx.serverId, "sentry.trace.get.request", params, (payload) => {
    if (!payload.trace) throw new SentryRequestError("Trace not found", "not_found");
    return adapt.traceDetail(payload.trace);
  });
}

export function useSpanAttributes(
  ctx: CockpitContext,
  traceId: string,
  spanId: string | null,
  projectSlug: string | null,
): SentryLoad<[string, string][]> {
  const params = useMemo(
    () =>
      spanId
        ? {
            connectionId: ctx.connectionId,
            traceId,
            spanId,
            ...(projectSlug ? { projectSlug } : {}),
            ...(pageFilter(ctx).statsPeriod ? { statsPeriod: pageFilter(ctx).statsPeriod } : {}),
          }
        : null,
    [ctx, projectSlug, spanId, traceId],
  );
  return useSentry(ctx.serverId, "sentry.span.get.request", params, (payload) =>
    Object.entries(payload.attributes).sort(([a], [b]) => a.localeCompare(b)),
  );
}

// ── releases ────────────────────────────────────────────────────────────

export function useReleases(ctx: CockpitContext, query: string): SentryLoad<ReleaseRow[]> {
  const params = useMemo(
    () => ({ ...pageFilter(ctx), ...(query ? { query } : {}), limit: 25 }),
    [ctx, query],
  );
  return useSentry(ctx.serverId, "sentry.releases.list.request", params, (payload) =>
    payload.releases.map(adapt.release),
  );
}

export interface ReleaseDetail {
  release: ReleaseRow;
  commits: ReleaseCommit[];
  deploys: { id: string; environment: string; name: string | null; finished_ms: number | null }[];
  newIssues: SentryIssue[];
}

export function useRelease(ctx: CockpitContext, version: string): SentryLoad<ReleaseDetail> {
  const params = useMemo(() => {
    const filter = pageFilter(ctx);
    return {
      connectionId: ctx.connectionId,
      version,
      ...(ctx.projects.length === 1 ? { project: Number(ctx.projects[0]) } : {}),
      ...(filter.statsPeriod ? { statsPeriod: filter.statsPeriod } : {}),
    };
  }, [ctx, version]);
  return useSentry(ctx.serverId, "sentry.release.get.request", params, (payload) => {
    if (!payload.release) throw new SentryRequestError("Release not found", "not_found");
    return {
      release: adapt.release(payload.release),
      commits: payload.commits.map((commit) => ({
        id: commit.id,
        message: commit.message,
        author: commit.author,
        dateCreated_ms: commit.date_ms,
      })),
      deploys: payload.deploys.map((deploy) => ({
        id: deploy.id,
        environment: deploy.environment,
        name: deploy.name,
        finished_ms: deploy.dateFinished_ms,
      })),
      newIssues: payload.newIssues.map(adapt.issue),
    };
  });
}

// ── alerts ──────────────────────────────────────────────────────────────

export interface AlertRules {
  monitors: AlertRuleRow[];
  alerts: AlertRuleRow[];
}

function mapRules(payload: {
  monitors: Parameters<typeof adapt.alertRule>[0][];
  alerts: Parameters<typeof adapt.alertRule>[0][];
}): AlertRules {
  return {
    // Sentry's Monitors list hides the per-project system "Issue Stream" detectors.
    monitors: payload.monitors
      .filter((rule) => rule.type !== "issue_stream")
      .map((rule) => adapt.alertRule(rule, "monitor")),
    alerts: payload.alerts.map((rule) => adapt.alertRule(rule, "alert")),
  };
}

export function useAlertRules(ctx: CockpitContext): SentryLoad<AlertRules> {
  const params = useMemo(
    () => ({
      connectionId: ctx.connectionId,
      ...(ctx.projects.length > 0 ? { projects: ctx.projects.map(Number) } : {}),
    }),
    [ctx.connectionId, ctx.projects],
  );
  return useSentry(ctx.serverId, "sentry.alerts.list.request", params, mapRules);
}

/** For the left column's "N triggered" badge, before a page context exists. */
export function useAlertRulesFor(
  serverId: string,
  connectionId: string | null,
): SentryLoad<AlertRules> {
  return useSentry(
    serverId,
    "sentry.alerts.list.request",
    connectionId ? { connectionId } : null,
    mapRules,
  );
}

export function useAlertHistory(
  ctx: CockpitContext,
  alertId: string,
  kind: string,
): SentryLoad<AlertHistoryEntry[]> {
  const params = useMemo(() => ({ ...pageFilter(ctx), alertId, kind }), [alertId, ctx, kind]);
  return useSentry(ctx.serverId, "sentry.alert.history.request", params, (payload) =>
    payload.entries.map(adapt.historyEntry),
  );
}

export function useIncidents(ctx: CockpitContext, monitorId: string): SentryLoad<AlertIncident[]> {
  const params = useMemo(() => ({ ...pageFilter(ctx), monitorId }), [ctx, monitorId]);
  return useSentry(ctx.serverId, "sentry.incidents.list.request", params, (payload) =>
    payload.incidents.map(adapt.incident),
  );
}

// ── crons ───────────────────────────────────────────────────────────────

export function useMonitors(ctx: CockpitContext, query: string): SentryLoad<MonitorRow[]> {
  const params = useMemo(
    () => ({
      connectionId: ctx.connectionId,
      ...(ctx.projects.length > 0 ? { projects: ctx.projects.map(Number) } : {}),
      ...(ctx.environment ? { environments: [ctx.environment] } : {}),
      ...(query ? { query } : {}),
    }),
    [ctx.connectionId, ctx.environment, ctx.projects, query],
  );
  return useSentry(ctx.serverId, "sentry.crons.list.request", params, (payload) =>
    payload.monitors.map(adapt.monitor),
  );
}

export function useCronCheckIns(ctx: CockpitContext, monitor: MonitorRow): SentryLoad<CheckIn[]> {
  const params = useMemo(() => {
    const filter = pageFilter(ctx);
    return {
      connectionId: ctx.connectionId,
      projectSlug: monitor.project?.slug ?? "",
      monitorSlug: monitor.slug,
      environments: filter.environments,
      statsPeriod: filter.statsPeriod,
      start_ms: filter.start_ms,
      end_ms: filter.end_ms,
      limit: 100,
    };
  }, [ctx, monitor.project?.slug, monitor.slug]);
  return useSentry(
    ctx.serverId,
    "sentry.cron.checkins.request",
    monitor.project ? params : null,
    (payload) => payload.checkins.map(adapt.checkIn),
  );
}

// ── dashboards ──────────────────────────────────────────────────────────

export function useDashboards(ctx: CockpitContext): SentryLoad<DashboardRow[]> {
  const params = useMemo(() => ({ connectionId: ctx.connectionId }), [ctx.connectionId]);
  return useSentry(ctx.serverId, "sentry.dashboards.list.request", params, (payload) =>
    payload.dashboards.map(adapt.dashboardRow),
  );
}

export function useDashboard(
  ctx: CockpitContext,
  dashboardId: string,
): SentryLoad<DashboardDetail> {
  const params = useMemo(
    () => ({ connectionId: ctx.connectionId, id: dashboardId }),
    [ctx.connectionId, dashboardId],
  );
  return useSentry(ctx.serverId, "sentry.dashboard.get.request", params, (payload) => {
    if (!payload.dashboard) throw new SentryRequestError("Dashboard not found", "not_found");
    return adapt.dashboard(payload.dashboard);
  });
}

export function useWidgetResult(
  ctx: CockpitContext,
  dashboardId: string,
  widgetId: string,
  enabled: boolean,
): SentryLoad<WidgetResult> {
  const params = useMemo(
    () => (enabled ? { ...pageFilter(ctx), dashboardId, widgetId } : null),
    [ctx, dashboardId, enabled, widgetId],
  );
  return useSentry(ctx.serverId, "sentry.dashboard.widget.query.request", params, (payload) => {
    if (!payload.result) throw new SentryRequestError("Widget has no data", null);
    return adapt.widgetResult(payload.result);
  });
}

// ── replays ─────────────────────────────────────────────────────────────

export function useReplays(ctx: CockpitContext, query: string): SentryLoad<ReplayRow[]> {
  const params = useMemo(
    () => ({ ...pageFilter(ctx), ...(query ? { query } : {}), limit: 50 }),
    [ctx, query],
  );
  return useSentry(ctx.serverId, "sentry.replays.list.request", params, (payload) =>
    payload.replays.map(adapt.replay),
  );
}

// ── triage ──────────────────────────────────────────────────────────────

export type IssueAction =
  | { kind: "resolve" }
  | { kind: "resolveInNextRelease" }
  | { kind: "unresolve" }
  | { kind: "archive" }
  | { kind: "bookmark"; value: boolean }
  | { kind: "assign"; actor: string | null };

function actionParams(action: IssueAction): {
  status?: string;
  ignoreUntilEscalating?: boolean;
  isBookmarked?: boolean;
  assignedTo?: string;
} {
  switch (action.kind) {
    case "resolve":
      return { status: "resolved" };
    case "resolveInNextRelease":
      return { status: "resolvedInNextRelease" };
    case "unresolve":
      return { status: "unresolved" };
    case "archive":
      return { status: "ignored", ignoreUntilEscalating: true };
    case "bookmark":
      return { isBookmarked: action.value };
    case "assign":
      return { assignedTo: action.actor ?? "" };
  }
}

export interface IssueMutation {
  run: (issueIds: readonly string[], action: IssueAction) => Promise<void>;
  pending: boolean;
  error: SentryRequestError | null;
}

/**
 * Bulk triage. The cockpit only offers it on `Can triage`; the daemon still refuses with
 * `read_only` otherwise.
 */
export function useIssueMutation(ctx: CockpitContext, onDone: () => void): IssueMutation {
  const client = useHostRuntimeClient(ctx.serverId);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<SentryRequestError | null>(null);
  const run = useCallback(
    async (issueIds: readonly string[], action: IssueAction) => {
      if (!client || issueIds.length === 0) return;
      setPending(true);
      setError(null);
      try {
        const payload = await client.sentry(
          "sentry.issues.update.request",
          { connectionId: ctx.connectionId, issueIds: [...issueIds], ...actionParams(action) },
          { timeout: 60_000 },
        );
        if (payload.error) setError(new SentryRequestError(payload.error, payload.errorCode));
        else onDone();
      } catch (caught) {
        setError(
          new SentryRequestError(caught instanceof Error ? caught.message : String(caught), null),
        );
      } finally {
        setPending(false);
      }
    },
    [client, ctx.connectionId, onDone],
  );
  return { run, pending, error };
}
