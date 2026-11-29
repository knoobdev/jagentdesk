import type { Logger } from "pino";
import type { SentryRequest } from "@jagentdesk/protocol/sentry/rpc-schemas";
import type { SessionOutboundMessage } from "../../../packages/server/src/server/plugins/builtin/host-api.js";
import { errorPayload, SentryError } from "./errors.js";
import * as ops from "./ops.js";
import { requireTriage, type ResolvedConnection, type SentryService } from "./service.js";

// One client session's `sentry.*` requests (spec 44.1, 44.3; contract in docs/sentry.md). Data
// requests resolve the connection per request, so a Default change applies at once.

type Push = (message: SessionOutboundMessage) => void;

function pageFilter(message: {
  projects?: number[];
  environments?: string[];
  statsPeriod?: string;
  start_ms?: number;
  end_ms?: number;
}): ops.PageFilter {
  return {
    projects: message.projects,
    environments: message.environments,
    statsPeriod: message.statsPeriod,
    start_ms: message.start_ms,
    end_ms: message.end_ms,
  };
}

export class SentrySession {
  private readonly unsubscribes: (() => void)[] = [];
  private stopped = false;

  constructor(
    private readonly service: SentryService,
    private readonly push: Push,
    private readonly logger: Logger,
  ) {}

  start(): void {
    this.unsubscribes.push(
      this.service.onChange(() => {
        if (this.stopped) return;
        this.push({ type: "sentry.connections.changed", payload: this.service.list() });
      }),
      this.service.onFlowFinished((event) => {
        if (this.stopped) return;
        this.push({ type: "sentry.auth.browser.finished", payload: event });
      }),
    );
  }

  stop(): void {
    this.stopped = true;
    for (const unsubscribe of this.unsubscribes.splice(0)) unsubscribe();
  }

  async handle(message: SentryRequest): Promise<void> {
    const responseType = message.type.replace(/\.request$/u, ".response");
    try {
      await this.service.ready();
      const payload = await this.dispatch(message);
      this.reply(responseType, {
        requestId: message.requestId,
        error: null,
        errorCode: null,
        ...payload,
      });
    } catch (error) {
      const failure = errorPayload(error);
      if (!(error instanceof SentryError))
        this.logger.warn({ err: error, type: message.type }, "Sentry request failed");
      this.reply(responseType, {
        requestId: message.requestId,
        ...failure,
        ...emptyPayload(message),
      });
    }
  }

  private reply(type: string, payload: Record<string, unknown>): void {
    if (this.stopped) return;
    this.push({ type, payload } as unknown as SessionOutboundMessage);
  }

  private async withApi<T>(
    connectionId: string | null | undefined,
    run: (resolved: ResolvedConnection) => Promise<T>,
  ): Promise<T> {
    const resolved = this.service.resolveWithOrganization(connectionId ?? null);
    const result = await run(resolved);
    this.service.noteSuccess(resolved.record.id);
    return result;
  }

  // oxlint-disable-next-line max-lines-per-function, complexity
  private async dispatch(message: SentryRequest): Promise<Record<string, unknown>> {
    switch (message.type) {
      case "sentry.connections.list.request":
        return this.service.list();
      case "sentry.connections.save.request":
        return { connection: await this.service.save(message.connection) };
      case "sentry.connections.delete.request":
        await this.service.remove(message.id);
        return {};
      case "sentry.connections.set_default.request":
        await this.service.setDefault(message.id);
        return {};
      case "sentry.connections.check.request":
        return { connection: await this.service.check(message.id) };
      case "sentry.connections.organizations.request":
        return { organizations: await this.service.organizations(message.id) };
      case "sentry.oauth_app.get.request":
        return { app: await this.service.oauthApp(message.url) };
      case "sentry.oauth_app.save.request":
        return {
          app: await this.service.saveOAuthApp(message.url, message.clientId, message.clientSecret),
        };
      case "sentry.oauth_app.delete.request":
        await this.service.deleteOAuthApp(message.url);
        return {};
      case "sentry.auth.browser_start.request":
        return this.service.startBrowserSignIn(message.id);
      case "sentry.auth.browser_cancel.request":
        this.service.cancelBrowserSignIn(message.flowId);
        return {};
      case "sentry.auth.sign_out.request":
        return { connection: await this.service.signOut(message.id) };
      case "sentry.projects.list.request":
        return this.withApi(message.connectionId, async ({ api }) => ({
          projects: await ops.listProjects(api),
        }));
      case "sentry.environments.list.request":
        return this.withApi(message.connectionId, async ({ api }) => ({
          environments: await ops.listEnvironments(api, message.projects),
        }));
      case "sentry.assignees.list.request":
        return this.withApi(message.connectionId, ({ api }) => ops.listAssignees(api));
      case "sentry.issues.list.request":
        return this.withApi(message.connectionId, ({ api }) =>
          ops.searchIssues(api, {
            ...pageFilter(message),
            cursor: message.cursor,
            limit: message.limit,
            query: message.query,
            sort: message.sort,
            groupStatsPeriod: message.groupStatsPeriod,
          }),
        );
      case "sentry.issues.count.request":
        return this.withApi(message.connectionId, async ({ api }) => ({
          counts: await ops.countIssues(api, { ...pageFilter(message), queries: message.queries }),
        }));
      case "sentry.issue.get.request":
        return this.withApi(message.connectionId, async ({ api }) => ({
          issue: await ops.getIssue(api, message.issueId),
        }));
      case "sentry.issue.events.request":
        return this.withApi(message.connectionId, async ({ api }) => {
          const { events, nextCursor } = await ops.issueEvents(api, {
            issueId: message.issueId,
            query: message.query,
            environments: message.environments,
            statsPeriod: message.statsPeriod,
            start_ms: message.start_ms,
            end_ms: message.end_ms,
            cursor: message.cursor,
            limit: message.limit,
          });
          return { events, nextCursor };
        });
      case "sentry.issue.tags.request":
        return this.withApi(message.connectionId, async ({ api }) => ({
          tags: await ops.issueTags(api, message),
        }));
      case "sentry.issue.tag_values.request":
        return this.withApi(message.connectionId, ({ api }) => ops.issueTagValues(api, message));
      case "sentry.event.get.request":
        return this.withApi(message.connectionId, async ({ api }) => ({
          event: await ops.getEvent(api, message),
        }));
      case "sentry.explore.query.request":
        return this.withApi(message.connectionId, ({ api }) =>
          ops.exploreQuery(api, {
            ...pageFilter(message),
            cursor: message.cursor,
            limit: message.limit,
            dataset: message.dataset,
            fields: message.fields,
            query: message.query,
            sort: message.sort,
          }),
        );
      case "sentry.explore.stats.request":
        return this.withApi(message.connectionId, ({ api }) =>
          ops.exploreStats(api, {
            ...pageFilter(message),
            dataset: message.dataset,
            yAxis: message.yAxis,
            query: message.query,
            interval: message.interval,
            groupBy: message.groupBy,
            topEvents: message.topEvents,
            sort: message.sort,
          }),
        );
      case "sentry.traces.list.request":
        return this.withApi(message.connectionId, ({ api }) =>
          ops.listTraces(api, {
            ...pageFilter(message),
            cursor: message.cursor,
            limit: message.limit,
            query: message.query,
            sort: message.sort,
          }),
        );
      case "sentry.trace.get.request":
        return this.withApi(message.connectionId, async ({ api }) => ({
          trace: await ops.getTrace(api, message),
        }));
      case "sentry.span.get.request":
        return this.withApi(message.connectionId, async ({ api }) => ({
          attributes: await ops.getSpanAttributes(api, message),
        }));
      case "sentry.releases.list.request":
        return this.withApi(message.connectionId, ({ api }) =>
          ops.listReleases(api, {
            ...pageFilter(message),
            cursor: message.cursor,
            limit: message.limit,
            query: message.query,
            sort: message.sort,
            status: message.status,
          }),
        );
      case "sentry.release.get.request":
        return this.withApi(message.connectionId, ({ api }) => ops.getRelease(api, message));
      case "sentry.alerts.list.request":
        return this.withApi(message.connectionId, ({ api }) => ops.listAlerts(api, message));
      case "sentry.alert.history.request":
        return this.withApi(message.connectionId, ({ api }) =>
          ops.alertHistory(api, {
            ...pageFilter(message),
            cursor: message.cursor,
            limit: message.limit,
            alertId: message.alertId,
            kind: message.kind,
          }),
        );
      case "sentry.incidents.list.request":
        return this.withApi(message.connectionId, ({ api }) =>
          ops.listIncidents(api, {
            ...pageFilter(message),
            cursor: message.cursor,
            limit: message.limit,
            monitorId: message.monitorId,
          }),
        );
      case "sentry.crons.list.request":
        return this.withApi(message.connectionId, async ({ api }) => ({
          monitors: await ops.listCrons(api, message),
        }));
      case "sentry.cron.checkins.request":
        return this.withApi(message.connectionId, ({ api }) => ops.cronCheckins(api, message));
      case "sentry.dashboards.list.request":
        return this.withApi(message.connectionId, ({ api }) =>
          ops.listDashboards(api, {
            cursor: message.cursor,
            limit: message.limit,
            query: message.query,
          }),
        );
      case "sentry.dashboard.get.request":
        return this.withApi(message.connectionId, async ({ api }) => ({
          dashboard: await ops.getDashboard(api, message.id),
        }));
      case "sentry.dashboard.widget.query.request":
        return this.withApi(message.connectionId, async ({ api }) => {
          const dashboard = await ops.getDashboard(api, message.dashboardId);
          return {
            widgetId: message.widgetId,
            result: await ops.runWidget(api, dashboard, message.widgetId, pageFilter(message)),
          };
        });
      case "sentry.replays.list.request":
        return this.withApi(message.connectionId, async ({ api }) => {
          const projects = await ops.listProjects(api).catch(() => []);
          return ops.listReplays(
            api,
            {
              ...pageFilter(message),
              cursor: message.cursor,
              limit: message.limit,
              query: message.query,
              sort: message.sort,
            },
            new Map(projects.map((project) => [project.id, project.slug])),
          );
        });
      case "sentry.tags.keys.request":
        return this.withApi(message.connectionId, async ({ api }) => ({
          keys: await ops.tagKeys(api, { ...pageFilter(message), dataset: message.dataset }),
        }));
      case "sentry.tags.values.request":
        return this.withApi(message.connectionId, async ({ api }) => ({
          values: await ops.tagValues(api, {
            ...pageFilter(message),
            key: message.key,
            search: message.search,
            dataset: message.dataset,
          }),
        }));
      case "sentry.issues.update.request":
        return this.withApi(message.connectionId, async ({ api, record }) => {
          requireTriage(record);
          return {
            issues: await ops.updateIssues(api, message.issueIds, {
              status: message.status,
              ignoreUntilEscalating: message.ignoreUntilEscalating,
              ignoreDuration_min: message.ignoreDuration_min,
              ignoreCount: message.ignoreCount,
              assignedTo: message.assignedTo,
              isBookmarked: message.isBookmarked,
              hasSeen: message.hasSeen,
            }),
          };
        });
      case "sentry.issue.comment.request":
        return this.withApi(message.connectionId, async ({ api, record }) => {
          requireTriage(record);
          return { activity: await ops.addComment(api, message.issueId, message.text) };
        });
      default:
        throw new SentryError("invalid_input", "Unknown Sentry request");
    }
  }
}

const CONNECTION_NULL = { connection: null };
const CURSOR_NULL = { nextCursor: null };

/** Required non-error fields of each response, filled on failure so the payload stays valid. */
const EMPTY_PAYLOADS: Partial<Record<SentryRequest["type"], Record<string, unknown>>> = {
  "sentry.connections.list.request": { connections: [], defaultId: null },
  "sentry.connections.save.request": CONNECTION_NULL,
  "sentry.connections.check.request": CONNECTION_NULL,
  "sentry.connections.organizations.request": { organizations: [] },
  "sentry.oauth_app.get.request": { app: null },
  "sentry.oauth_app.save.request": { app: null },
  "sentry.auth.browser_start.request": {
    flowId: null,
    mode: null,
    openUrl: null,
    userCode: null,
    expiresAt_ms: null,
  },
  "sentry.auth.sign_out.request": CONNECTION_NULL,
  "sentry.projects.list.request": { projects: [] },
  "sentry.environments.list.request": { environments: [] },
  "sentry.assignees.list.request": { users: [], teams: [] },
  "sentry.issues.list.request": { issues: [], total: null, ...CURSOR_NULL },
  "sentry.issues.count.request": { counts: {} },
  "sentry.issue.get.request": { issue: null },
  "sentry.issue.events.request": { events: [], ...CURSOR_NULL },
  "sentry.issue.tags.request": { tags: [] },
  "sentry.issue.tag_values.request": { values: [], ...CURSOR_NULL },
  "sentry.event.get.request": { event: null },
  "sentry.explore.query.request": { table: null, ...CURSOR_NULL },
  "sentry.explore.stats.request": { series: [], interval_ms: null },
  "sentry.traces.list.request": { traces: [], ...CURSOR_NULL },
  "sentry.trace.get.request": { trace: null },
  "sentry.span.get.request": { attributes: {} },
  "sentry.releases.list.request": { releases: [], ...CURSOR_NULL },
  "sentry.release.get.request": { release: null, commits: [], deploys: [], newIssues: [] },
  "sentry.alerts.list.request": { alerts: [], monitors: [] },
  "sentry.alert.history.request": { entries: [], ...CURSOR_NULL },
  "sentry.incidents.list.request": { incidents: [], ...CURSOR_NULL },
  "sentry.crons.list.request": { monitors: [] },
  "sentry.cron.checkins.request": { checkins: [], ...CURSOR_NULL },
  "sentry.dashboards.list.request": { dashboards: [], ...CURSOR_NULL },
  "sentry.dashboard.get.request": { dashboard: null },
  "sentry.dashboard.widget.query.request": { widgetId: "", result: null },
  "sentry.replays.list.request": { replays: [], ...CURSOR_NULL },
  "sentry.tags.keys.request": { keys: [] },
  "sentry.tags.values.request": { values: [] },
  "sentry.issues.update.request": { issues: [] },
  "sentry.issue.comment.request": { activity: null },
};

function emptyPayload(message: SentryRequest): Record<string, unknown> {
  // A failed widget still names its widget, so the dashboard knows which tile failed.
  if (message.type === "sentry.dashboard.widget.query.request")
    return { widgetId: message.widgetId, result: null };
  return EMPTY_PAYLOADS[message.type] ?? {};
}
