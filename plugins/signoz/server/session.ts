import { randomUUID } from "node:crypto";
import type { Logger } from "pino";
import type { SignozLogRow, SignozRequest } from "@jagentdesk/protocol/signoz/rpc-schemas";
import type { SessionOutboundMessage } from "../../../packages/server/src/server/plugins/builtin/host-api.js";
import { getDashboard, listDashboards, runPanel } from "./dashboards.js";
import { errorPayload, SignozError } from "./errors.js";
import * as ops from "./ops.js";
import { requireWrite, type SignozService } from "./service.js";

// One client session's `signoz.*` requests (spec 43.1, 43.3; contract in docs/signoz.md). Data
// requests resolve the connection per request, so a Default change applies at once.

export const TAIL_INTERVAL_MS = 2_000;
const TAIL_MAX_SUBSCRIPTIONS = 3;
const TAIL_BATCH = 200;
/** First poll looks this far back so the tail opens with recent context. */
const TAIL_LOOKBACK_MS = 30_000;

interface TailState {
  connectionId: string | null;
  filter: string;
  cursor_ms: number;
  seen: Set<string>;
  timer: ReturnType<typeof setTimeout> | null;
  running: boolean;
}

type Push = (message: SessionOutboundMessage) => void;

export class SignozSession {
  private readonly tails = new Map<string, TailState>();
  private unsubscribe: (() => void) | null = null;
  private stopped = false;

  constructor(
    private readonly service: SignozService,
    private readonly push: Push,
    private readonly logger: Logger,
  ) {}

  start(): void {
    this.unsubscribe = this.service.onChange(() => {
      if (this.stopped) return;
      this.push({ type: "signoz.connections.changed", payload: this.service.list() });
    });
  }

  stop(): void {
    this.stopped = true;
    this.unsubscribe?.();
    this.unsubscribe = null;
    for (const tail of this.tails.values()) if (tail.timer) clearTimeout(tail.timer);
    this.tails.clear();
  }

  async handle(message: SignozRequest): Promise<void> {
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
      if (!(error instanceof SignozError))
        this.logger.warn({ err: error, type: message.type }, "SigNoz request failed");
      this.reply(responseType, {
        requestId: message.requestId,
        ...failure,
        ...emptyPayload(message.type),
      });
    }
  }

  private reply(type: string, payload: Record<string, unknown>): void {
    if (this.stopped) return;
    this.push({ type, payload } as unknown as SessionOutboundMessage);
  }

  private resolve(connectionId: string | null | undefined) {
    return this.service.resolve(connectionId ?? null);
  }

  private async withApi<T>(
    connectionId: string | null | undefined,
    run: (resolved: ReturnType<SignozService["resolve"]>) => Promise<T>,
  ): Promise<T> {
    const resolved = this.resolve(connectionId);
    const result = await run(resolved);
    this.service.noteSuccess(resolved.record.id);
    return result;
  }

  // oxlint-disable-next-line max-lines-per-function, complexity
  private async dispatch(message: SignozRequest): Promise<Record<string, unknown>> {
    switch (message.type) {
      case "signoz.connections.list.request":
        return this.service.list();
      case "signoz.connections.save.request":
        return { connection: await this.service.save(message.connection) };
      case "signoz.connections.delete.request":
        await this.service.remove(message.id);
        return {};
      case "signoz.connections.set_default.request":
        await this.service.setDefault(message.id);
        return {};
      case "signoz.connections.check.request":
        return { connection: await this.service.check(message.id) };
      case "signoz.auth.browser_complete.request":
        return {
          connection: await this.service.completeBrowserSignIn(message.id, {
            accessToken: message.accessToken,
            refreshToken: message.refreshToken,
            expiresIn: null,
          }),
        };
      case "signoz.auth.sign_out.request":
        return { connection: await this.service.signOut(message.id) };
      case "signoz.services.list.request":
        return this.withApi(message.connectionId, async ({ api }) => ({
          services: await ops.listServices(api, message.start_ms, message.end_ms),
        }));
      case "signoz.service.overview.request":
        return this.withApi(message.connectionId, ({ api }) =>
          ops.serviceOverview(api, {
            service: message.service,
            start_ms: message.start_ms,
            end_ms: message.end_ms,
            step_s: message.step_s,
          }),
        );
      case "signoz.service.operations.request":
        return this.withApi(message.connectionId, async ({ api }) => ({
          operations: await ops.serviceOperations(
            api,
            message.service,
            message.start_ms,
            message.end_ms,
          ),
        }));
      case "signoz.traces.search.request": {
        const { type: _type, requestId: _id, connectionId, ...input } = message;
        return this.withApi(connectionId, ({ api }) => ops.searchTraces(api, input));
      }
      case "signoz.trace.get.request":
        return this.withApi(message.connectionId, async ({ api }) => ({
          trace: await ops.getTrace(api, message.traceId, message.maxSpans),
        }));
      case "signoz.logs.search.request": {
        const { type: _type, requestId: _id, connectionId, ...input } = message;
        return this.withApi(connectionId, ({ api }) => ops.searchLogs(api, input));
      }
      case "signoz.logs.tail.subscribe.request":
        return {
          subscriptionId: this.subscribeTail(message.connectionId ?? null, message.filter ?? ""),
        };
      case "signoz.logs.tail.unsubscribe.request":
        this.unsubscribeTail(message.subscriptionId);
        return {};
      case "signoz.query.aggregate.request": {
        const { type: _type, requestId: _id, connectionId, ...input } = message;
        return this.withApi(connectionId, async ({ api }) => {
          const { truncated: _truncated, ...result } = await ops.aggregate(api, input);
          return { result };
        });
      }
      case "signoz.metrics.list.request": {
        const { type: _type, requestId: _id, connectionId, ...input } = message;
        return this.withApi(connectionId, async ({ api }) => ({
          metrics: await ops.listMetrics(api, input),
        }));
      }
      case "signoz.metrics.query.request": {
        const { type: _type, requestId: _id, connectionId, ...input } = message;
        return this.withApi(connectionId, async ({ api }) => {
          const { metric, result } = await ops.queryMetric(api, input);
          const { truncated: _truncated, ...wire } = result;
          return { metric, result: wire };
        });
      }
      case "signoz.dashboards.list.request":
        return this.withApi(message.connectionId, ({ api }) =>
          listDashboards(api, {
            search: message.search,
            limit: message.limit,
            offset: message.offset,
          }),
        );
      case "signoz.dashboard.get.request":
        return this.withApi(message.connectionId, async ({ api }) => ({
          dashboard: (await getDashboard(api, message.id)).dashboard,
        }));
      case "signoz.dashboard.panel.query.request":
        return this.withApi(message.connectionId, async ({ api }) => {
          const loaded = await getDashboard(api, message.dashboardId);
          const { truncated: _truncated, ...result } = await runPanel(api, loaded, {
            panelId: message.panelId,
            start_ms: message.start_ms,
            end_ms: message.end_ms,
            variables: message.variables,
          });
          return { panelId: message.panelId, result };
        });
      case "signoz.alerts.list.request":
        return this.withApi(message.connectionId, async ({ api }) => ({
          alerts: await ops.listAlerts(api),
        }));
      case "signoz.alert_rules.list.request":
        return this.withApi(message.connectionId, async ({ api }) => ({
          rules: await ops.listAlertRules(api),
        }));
      case "signoz.alert_rule.get.request":
        return this.withApi(message.connectionId, async ({ api }) => {
          const { rule, definition } = await ops.getAlertRule(api, message.id);
          return { rule, definitionJson: JSON.stringify(definition, null, 2) };
        });
      case "signoz.alert.history.request":
        return this.withApi(message.connectionId, async ({ api }) => ({
          entries: await ops.alertHistory(api, {
            ruleId: message.ruleId,
            start_ms: message.start_ms,
            end_ms: message.end_ms,
            limit: message.limit,
          }),
        }));
      case "signoz.alert_rule.set_disabled.request":
        return this.withApi(message.connectionId, async ({ api, record }) => {
          requireWrite(record);
          return { rule: await ops.setAlertRuleDisabled(api, message.id, message.disabled) };
        });
      case "signoz.exceptions.list.request": {
        const { type: _type, requestId: _id, connectionId, ...input } = message;
        return this.withApi(connectionId, ({ api }) => ops.listExceptions(api, input));
      }
      case "signoz.exception.get.request":
        return this.withApi(message.connectionId, async ({ api }) => ({
          exception: await ops.getException(api, message.groupId, message.timestampNs),
        }));
      case "signoz.fields.keys.request": {
        const { type: _type, requestId: _id, connectionId, ...input } = message;
        return this.withApi(connectionId, ({ api }) => ops.fieldKeys(api, input));
      }
      case "signoz.fields.values.request": {
        const { type: _type, requestId: _id, connectionId, ...input } = message;
        return this.withApi(connectionId, ({ api }) => ops.fieldValues(api, input));
      }
      default:
        throw new SignozError("invalid_input", "Unknown SigNoz request");
    }
  }

  // ── live tail ─────────────────────────────────────────────────────────

  private subscribeTail(connectionId: string | null, filter: string): string {
    this.resolve(connectionId);
    if (this.tails.size >= TAIL_MAX_SUBSCRIPTIONS) {
      throw new SignozError(
        "invalid_input",
        `At most ${TAIL_MAX_SUBSCRIPTIONS} live tails per window`,
      );
    }
    const id = randomUUID();
    this.tails.set(id, {
      connectionId,
      filter,
      cursor_ms: Date.now() - TAIL_LOOKBACK_MS,
      seen: new Set(),
      timer: null,
      running: false,
    });
    this.scheduleTail(id, 0);
    return id;
  }

  private unsubscribeTail(id: string): void {
    const tail = this.tails.get(id);
    if (tail?.timer) clearTimeout(tail.timer);
    this.tails.delete(id);
  }

  private scheduleTail(id: string, delay: number): void {
    const tail = this.tails.get(id);
    if (!tail || this.stopped) return;
    tail.timer = setTimeout(() => void this.pollTail(id), delay);
  }

  private async pollTail(id: string): Promise<void> {
    const tail = this.tails.get(id);
    if (!tail || tail.running || this.stopped) return;
    tail.running = true;
    try {
      const { api, record } = this.resolve(tail.connectionId);
      const end = Date.now();
      // Logs arrive late through the collector; re-read a short overlap and drop seen ids.
      const start = Math.min(tail.cursor_ms, end - 5_000);
      const { logs } = await ops.searchLogs(api, {
        start_ms: start,
        end_ms: end,
        filter: tail.filter,
        limit: TAIL_BATCH,
        order: "asc",
      });
      if (!this.tails.has(id)) return;
      const fresh: SignozLogRow[] = logs.filter((log) => !tail.seen.has(log.id));
      for (const log of fresh) tail.seen.add(log.id);
      if (tail.seen.size > 5_000) tail.seen = new Set(fresh.map((log) => log.id));
      const newest = fresh.at(-1)?.timestamp_ms;
      tail.cursor_ms = Math.max(newest ?? tail.cursor_ms, end - 10_000);
      this.service.noteSuccess(record.id);
      if (fresh.length > 0) {
        this.push({
          type: "signoz.logs.tail.batch",
          payload: { subscriptionId: id, logs: fresh, error: null, errorCode: null },
        });
      }
    } catch (error) {
      const failure = errorPayload(error);
      this.push({
        type: "signoz.logs.tail.batch",
        payload: { subscriptionId: id, logs: [], ...failure },
      });
    } finally {
      tail.running = false;
      this.scheduleTail(id, TAIL_INTERVAL_MS);
    }
  }
}

const CONNECTION_NULL = { connection: null };

/** Required non-error fields of each response, filled on failure so the payload stays valid. */
const EMPTY_PAYLOADS: Partial<Record<SignozRequest["type"], Record<string, unknown>>> = {
  "signoz.connections.list.request": { connections: [], defaultId: null },
  "signoz.connections.save.request": CONNECTION_NULL,
  "signoz.connections.check.request": CONNECTION_NULL,
  "signoz.auth.browser_complete.request": CONNECTION_NULL,
  "signoz.auth.sign_out.request": CONNECTION_NULL,
  "signoz.services.list.request": { services: [] },
  "signoz.service.overview.request": { latency: [], throughput: [], errorRate: [], step_s: null },
  "signoz.service.operations.request": { operations: [] },
  "signoz.traces.search.request": { traces: [], nextOffset: null },
  "signoz.trace.get.request": { trace: null },
  "signoz.logs.search.request": { logs: [], nextOffset: null },
  "signoz.logs.tail.subscribe.request": { subscriptionId: null },
  "signoz.query.aggregate.request": { result: null },
  "signoz.metrics.list.request": { metrics: [] },
  "signoz.metrics.query.request": { metric: null, result: null },
  "signoz.dashboards.list.request": { dashboards: [], total: 0 },
  "signoz.dashboard.get.request": { dashboard: null },
  "signoz.dashboard.panel.query.request": { panelId: "", result: null },
  "signoz.alerts.list.request": { alerts: [] },
  "signoz.alert_rules.list.request": { rules: [] },
  "signoz.alert_rule.get.request": { rule: null, definitionJson: null },
  "signoz.alert.history.request": { entries: [] },
  "signoz.alert_rule.set_disabled.request": { rule: null },
  "signoz.exceptions.list.request": { groups: [], total: null },
  "signoz.exception.get.request": { exception: null },
  "signoz.fields.keys.request": { keys: [], complete: true },
  "signoz.fields.values.request": { values: [], complete: true },
};

function emptyPayload(type: SignozRequest["type"]): Record<string, unknown> {
  return EMPTY_PAYLOADS[type] ?? {};
}
