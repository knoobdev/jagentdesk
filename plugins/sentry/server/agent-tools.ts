import { z } from "zod";
import type {
  SentryEventDetail,
  SentryException,
  SentryFrame,
  SentryIssue,
  SentryRelease,
  SentryTraceSpan,
} from "@jagentdesk/protocol/sentry/rpc-schemas";
import type {
  AgentPermissionResponse,
  JAgentDeskToolDefinition,
  JAgentDeskToolResult,
} from "../../../packages/server/src/server/plugins/builtin/host-api.js";
import { SentryError } from "./errors.js";
import * as ops from "./ops.js";
import { isUserTag, MASK, maskValue } from "./pii.js";
import { requireTriage, type ResolvedConnection, type SentryService } from "./service.js";

// sentry_* agent tools (spec 44.2, ADR-0070 §3–4). Reads run without asking. Writes exist only in
// the catalog of an agent launched while some connection is Can triage, check that the target
// connection is, and always raise the JAgentDesk permission card first. Results are compact JSON:
// at most 100 issues / 200 events, stack traces cut to 30 frames with code context, `truncated` and
// a hint; PII masked unless the connection shows it to agents. Tokens never reach a result.

export const MAX_ISSUES = 100;
export const MAX_EVENTS = 200;
export const MAX_FRAMES = 30;
export const MAX_SPANS = 200;
const CONTEXT_LINES = 3;

export const SENTRY_READ_TOOL_NAMES = [
  "sentry_list_projects",
  "sentry_search_issues",
  "sentry_get_issue",
  "sentry_list_issue_events",
  "sentry_get_event",
  "sentry_issue_tag_values",
  "sentry_search_events",
  "sentry_get_trace",
  "sentry_list_releases",
  "sentry_get_release",
  "sentry_list_alerts",
  "sentry_list_crons",
  "sentry_list_replays",
] as const;

export const SENTRY_WRITE_TOOL_NAMES = ["sentry_update_issue", "sentry_add_issue_comment"] as const;

export interface SentryToolPermissionRequest {
  name: string;
  kind: "tool";
  title: string;
  description: string;
  input: Record<string, unknown>;
}

export interface SentryAgentToolDependencies {
  service: SentryService;
  callerAgentId: string | null;
  requestPermission: (
    agentId: string,
    request: SentryToolPermissionRequest,
  ) => Promise<AgentPermissionResponse>;
  /** Include the write group (some connection could triage when the catalog was built). */
  includeWrites: boolean;
}

const ACCESS_LABEL: Record<string, string> = {
  can_triage: "can triage",
  read_only: "read only",
};

/** Launch instruction while the host has Sentry connections (spec 44.2). */
export function sentryAgentInstruction(
  connections: readonly {
    name: string;
    url: string;
    organization: { slug: string } | null;
    access: string | null;
    isDefault: boolean;
  }[],
): string {
  const list = connections
    .map(
      (connection) =>
        `${connection.name} (${connection.url}, organization ${connection.organization?.slug ?? "not chosen"}, ${ACCESS_LABEL[connection.access ?? ""] ?? "access unknown"}${connection.isDefault ? ", default" : ""})`,
    )
    .join("; ");
  return [
    `Sentry: JAgentDesk is connected to ${list}.`,
    "For errors, issues, events, stack traces, traces, releases, alerts, crons and replays in these organizations use the JAgentDesk `sentry_*` tools (for example `sentry_search_issues` then `sentry_get_issue`); if your tools are deferred, find them with tool search first.",
    "Do not use another Sentry MCP server or connector for these organizations. Pass `connection` to use a connection other than the default.",
  ].join(" ");
}

class ToolFailure extends Error {}

const connectionInput = z
  .string()
  .optional()
  .describe("Sentry connection name, id or organization slug. Omit for the host's Default.");
const projectsInput = z
  .array(z.string())
  .optional()
  .describe("Project slugs (or numeric ids) to limit to. Omit for every project you can see.");
const environmentsInput = z.array(z.string()).optional().describe("Environments, e.g. production.");
const periodInput = z
  .string()
  .optional()
  .describe(
    "Relative window ending now: 1h, 24h, 7d, 14d, 30d, 90d. Ignored when start_ms is set.",
  );
const startInput = z.number().optional().describe("Window start, epoch milliseconds.");
const endInput = z.number().optional().describe("Window end, epoch milliseconds (default now).");
const issueInput = z.string().min(1).describe("Issue numeric id or short id such as WEB-JS-4.");

const filterShape = {
  connection: connectionInput,
  projects: projectsInput,
  environments: environmentsInput,
  statsPeriod: periodInput,
  start_ms: startInput,
  end_ms: endInput,
};

function json(value: unknown): JAgentDeskToolResult {
  return { content: [{ type: "text", text: JSON.stringify(value) }] };
}

interface Ctx {
  connection: ResolvedConnection;
  /** Resolves project slugs to ids (cached per call). */
  projectIds(slugs: string[] | undefined): Promise<number[] | undefined>;
}

interface ToolSpec<Shape extends z.ZodRawShape> {
  name: string;
  title: string;
  description: string;
  inputSchema: Shape;
  permission?: (
    input: z.infer<z.ZodObject<Shape>>,
    connection: ResolvedConnection,
  ) => { title: string; description: string };
  run: (input: z.infer<z.ZodObject<Shape>>, ctx: Ctx) => Promise<Record<string, unknown>>;
}

function define<Shape extends z.ZodRawShape>(
  deps: SentryAgentToolDependencies,
  spec: ToolSpec<Shape>,
): JAgentDeskToolDefinition {
  const schema = z.object(spec.inputSchema);
  const suffix = spec.permission
    ? " Needs a Sentry connection that can triage (event:write) and the user's approval."
    : " Read-only, auto-approved.";
  return {
    name: spec.name,
    title: spec.title,
    description: spec.description + suffix,
    inputSchema: spec.inputSchema,
    async handler(raw: unknown) {
      try {
        const input = schema.parse(raw ?? {});
        await deps.service.ready();
        const connectionName = (input as { connection?: string }).connection;
        const connection = deps.service.resolveWithOrganization(connectionName ?? null);
        if (spec.permission) {
          requireTriage(connection.record);
          if (!deps.callerAgentId)
            throw new ToolFailure(`${spec.name} is only available to agents.`);
          const ask = spec.permission(input, connection);
          const decision = await deps.requestPermission(deps.callerAgentId, {
            name: spec.name,
            kind: "tool",
            title: ask.title,
            description: ask.description,
            input: input as Record<string, unknown>,
          });
          if (decision.behavior !== "allow") throw new ToolFailure("Denied by user.");
        }
        let projectCache: Map<string, number> | null = null;
        const ctx: Ctx = {
          connection,
          async projectIds(slugs) {
            if (!slugs || slugs.length === 0) return undefined;
            if (!projectCache && slugs.some((slug) => !/^\d+$/u.test(slug))) {
              const projects = await ops.listProjects(connection.api);
              projectCache = new Map(projects.map((project) => [project.slug, Number(project.id)]));
            }
            return slugs.map((slug) => {
              if (/^\d+$/u.test(slug)) return Number(slug);
              const id = projectCache?.get(slug);
              if (id === undefined)
                throw new ToolFailure(
                  `No project "${slug}". Projects: ${[...(projectCache?.keys() ?? [])].join(", ")}`,
                );
              return id;
            });
          },
        };
        const result = await spec.run(input, ctx);
        deps.service.noteSuccess(connection.record.id);
        const payload = {
          connection: connection.record.name,
          organization: connection.record.organization?.slug ?? null,
          ...result,
        };
        return json(connection.record.showPiiToAgents ? payload : maskValue(payload));
      } catch (error) {
        return { content: [{ type: "text", text: toolErrorText(error) }], isError: true };
      }
    },
  };
}

function toolErrorText(error: unknown): string {
  if (error instanceof SentryError) return `${error.code}: ${error.message}`;
  if (error instanceof ToolFailure) return error.message;
  if (error instanceof z.ZodError) {
    const issues = error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
    return `invalid_input: ${issues.join("; ")}`;
  }
  return error instanceof Error ? error.message : String(error);
}

async function filterOf(
  input: {
    projects?: string[];
    environments?: string[];
    statsPeriod?: string;
    start_ms?: number;
    end_ms?: number;
  },
  ctx: Ctx,
): Promise<ops.PageFilter> {
  const start_ms = input.start_ms;
  const end_ms = start_ms !== undefined ? (input.end_ms ?? Date.now()) : undefined;
  if (start_ms !== undefined && end_ms !== undefined && start_ms >= end_ms)
    throw new ToolFailure("start_ms must be before end_ms");
  return {
    projects: await ctx.projectIds(input.projects),
    environments: input.environments,
    statsPeriod: input.statsPeriod,
    start_ms,
    end_ms,
  };
}

function compactIssue(issue: SentryIssue) {
  return {
    id: issue.id,
    shortId: issue.shortId,
    title: issue.title,
    culprit: issue.culprit || undefined,
    level: issue.level,
    status: issue.status,
    substatus: issue.substatus ?? undefined,
    priority: issue.priority ?? undefined,
    isUnhandled: issue.isUnhandled || undefined,
    project: issue.project.slug,
    events: issue.count,
    users: issue.userCount,
    firstSeen_ms: issue.firstSeen_ms,
    lastSeen_ms: issue.lastSeen_ms,
    assignedTo: issue.assignedTo?.name ?? undefined,
    webUrl: issue.webUrl,
  };
}

/** Context lines within ±3 of the frame's line. */
function frameContext(frame: SentryFrame): string[] | undefined {
  if (frame.context.length === 0 || frame.lineNo === null) return undefined;
  const line = frame.lineNo;
  return frame.context
    .filter(([number]) => Math.abs(number - line) <= CONTEXT_LINES)
    .map(([number, code]) => `${number === line ? ">" : " "}${number} ${code}`);
}

function compactFrame(frame: SentryFrame) {
  return {
    function: frame.function ?? undefined,
    file: frame.filename ?? frame.absPath ?? frame.module ?? undefined,
    line: frame.lineNo ?? undefined,
    col: frame.colNo ?? undefined,
    inApp: frame.inApp,
    ...(frame.inApp ? { context: frameContext(frame) } : {}),
    ...(frame.inApp && Object.keys(frame.vars).length ? { vars: frame.vars } : {}),
  };
}

/**
 * At most `max` frames per stack, crashing frame last (Sentry's order). In-app frames are kept
 * first, then the frames nearest the crash; dropped frames are counted.
 */
export function pickFrames(frames: readonly SentryFrame[], max = MAX_FRAMES) {
  if (frames.length <= max) return { frames: [...frames], omitted: 0 };
  const keep = new Set<number>([frames.length - 1]);
  for (let index = frames.length - 1; index >= 0 && keep.size < max; index -= 1)
    if (frames[index].inApp) keep.add(index);
  for (let index = frames.length - 1; index >= 0 && keep.size < max; index -= 1) keep.add(index);
  const picked = frames.filter((_, index) => keep.has(index));
  return { frames: picked, omitted: frames.length - picked.length };
}

function compactException(exception: SentryException, budget: number) {
  const { frames, omitted } = pickFrames(exception.frames, budget);
  return {
    type: exception.type ?? undefined,
    value: exception.value ?? undefined,
    mechanism: exception.mechanism ?? undefined,
    handled: exception.handled ?? undefined,
    frames: frames.map(compactFrame),
    ...(omitted ? { framesOmitted: omitted } : {}),
  };
}

function compactEvent(event: SentryEventDetail, options: { breadcrumbs: number }) {
  // The frame cap is shared across chained exceptions; the crashing (last) one gets the most.
  let budget = MAX_FRAMES;
  const exceptions = event.exceptions
    .toReversed()
    .map((exception) => {
      const share = Math.max(5, budget);
      const compact = compactException(exception, Math.min(share, MAX_FRAMES));
      budget = Math.max(0, budget - compact.frames.length);
      return compact;
    })
    .toReversed();
  const crumbs = event.breadcrumbs.slice(-options.breadcrumbs);
  return {
    eventId: event.eventId,
    issueId: event.issueId,
    title: event.title,
    message: event.logentry ?? (event.message || undefined),
    level: event.level ?? undefined,
    platform: event.platform ?? undefined,
    dateCreated_ms: event.dateCreated_ms,
    release: event.release ?? undefined,
    environment: event.environment ?? undefined,
    exceptions,
    breadcrumbs: crumbs.map((crumb) => ({
      t_ms: crumb.timestamp_ms,
      type: crumb.type,
      category: crumb.category ?? undefined,
      level: crumb.level,
      message: crumb.message ?? undefined,
      ...(Object.keys(crumb.data).length ? { data: crumb.data } : {}),
    })),
    ...(event.breadcrumbs.length > crumbs.length
      ? { breadcrumbsOmitted: event.breadcrumbs.length - crumbs.length }
      : {}),
    contexts: event.contexts,
    tags: Object.fromEntries(
      event.tags.map((tag) => [tag.key, isUserTag(tag.key) ? MASK_IF_PII : tag.value]),
    ),
    user: event.user ?? undefined,
    request: event.request ?? undefined,
    traceId: event.traceId ?? undefined,
    previousEventId: event.previousEventId ?? undefined,
    nextEventId: event.nextEventId ?? undefined,
    webUrl: event.webUrl,
  };
}

/** Marker replaced per connection: masked unless the connection shows PII to agents. */
const MASK_IF_PII = "\u0000pii";

function unmaskMarker(value: unknown, show: boolean, original: Record<string, string>): unknown {
  if (!value || typeof value !== "object") return value;
  const tags = (value as { tags?: Record<string, string> }).tags;
  if (tags) {
    for (const key of Object.keys(tags))
      if (tags[key] === MASK_IF_PII) tags[key] = show ? (original[key] ?? "") : MASK;
  }
  return value;
}

function eventForAgent(event: SentryEventDetail, show: boolean, breadcrumbs = 30) {
  const original = Object.fromEntries(event.tags.map((tag) => [tag.key, tag.value]));
  return unmaskMarker(compactEvent(event, { breadcrumbs }), show, original);
}

function cap<T>(rows: readonly T[], max: number, hint: string) {
  if (rows.length <= max) return { rows: [...rows], truncated: false as const };
  return { rows: rows.slice(0, max), truncated: true as const, hint };
}

function compactSpan(span: SentryTraceSpan, traceStart: number) {
  return {
    spanId: span.spanId,
    parentSpanId: span.parentSpanId ?? undefined,
    depth: span.depth,
    op: span.op,
    description: span.description || span.name || undefined,
    project: span.projectSlug,
    offset_ms: Math.round((span.start_ms - traceStart) * 1000) / 1000,
    duration_ms: Math.round(span.duration_ms * 1000) / 1000,
    ...(span.errors.length
      ? {
          errors: span.errors.map((error) => ({
            issueId: error.issueId,
            shortId: error.shortId ?? undefined,
            eventId: error.eventId,
            title: error.title,
          })),
        }
      : {}),
  };
}

/** Error spans, their ancestors, then the rest in tree order — at most `max`. */
export function pickSpans(spans: readonly SentryTraceSpan[], max: number): SentryTraceSpan[] {
  if (spans.length <= max) return [...spans];
  const byId = new Map(spans.map((span) => [span.spanId, span]));
  const keep = new Set<string>();
  const add = (span: SentryTraceSpan) => {
    const chain: string[] = [];
    let current: SentryTraceSpan | undefined = span;
    while (current && !keep.has(current.spanId)) {
      chain.push(current.spanId);
      current = current.parentSpanId ? byId.get(current.parentSpanId) : undefined;
    }
    if (keep.size + chain.length <= max) for (const id of chain) keep.add(id);
  };
  for (const span of spans) if (span.depth === 0) add(span);
  for (const span of spans) if (span.errors.length > 0) add(span);
  for (const span of spans) {
    if (keep.size >= max) break;
    keep.add(span.spanId);
  }
  return spans.filter((span) => keep.has(span.spanId));
}

// oxlint-disable-next-line max-lines-per-function
function readTools(deps: SentryAgentToolDependencies): JAgentDeskToolDefinition[] {
  return [
    define(deps, {
      name: "sentry_list_projects",
      title: "List Sentry projects",
      description: "Projects of the organization (slug, platform, teams, environments).",
      inputSchema: { connection: connectionInput },
      async run(_input, { connection }) {
        const projects = await ops.listProjects(connection.api);
        return {
          projects: projects.map((project) => ({
            id: project.id,
            slug: project.slug,
            platform: project.platform,
            teams: project.teams,
            environments: project.environments,
            isMember: project.isMember,
          })),
        };
      },
    }),
    define(deps, {
      name: "sentry_search_issues",
      title: "Search Sentry issues",
      description:
        "Search the issue stream with Sentry search syntax, e.g. `is:unresolved level:error`, `release:1.2.0`, `assigned:me`, `error.type:TypeError`, `firstSeen:-24h`. sort: date (Last Seen, default), new (First Seen), freq (Events), user (Users). Default window 14d. At most 100 issues.",
      inputSchema: {
        ...filterShape,
        query: z.string().optional().describe("Sentry search query (default `is:unresolved`)."),
        sort: z.string().optional(),
        limit: z.number().int().positive().optional().describe("Default 25, at most 100."),
        cursor: z.string().optional().describe("nextCursor of a previous call."),
      },
      async run(input, ctx) {
        const result = await ops.searchIssues(ctx.connection.api, {
          ...(await filterOf(input, ctx)),
          query: input.query,
          sort: input.sort,
          limit: Math.min(input.limit ?? 25, MAX_ISSUES),
          cursor: input.cursor,
          groupStatsPeriod: "",
        });
        return {
          query: input.query ?? "is:unresolved",
          total: result.total,
          issues: result.issues.map(compactIssue),
          nextCursor: result.nextCursor,
          truncated: result.nextCursor !== null,
          ...(result.nextCursor
            ? { hint: "More issues match: narrow the query or pass nextCursor as cursor." }
            : {}),
        };
      },
    }),
    define(deps, {
      name: "sentry_get_issue",
      title: "Get a Sentry issue",
      description:
        "One issue: summary, event and user counts, first/last seen and release, the main tags, and the latest event with its exception and stack trace (at most 30 frames, in-app frames with code context) and breadcrumbs.",
      inputSchema: {
        connection: connectionInput,
        issue: issueInput,
        environments: environmentsInput,
      },
      async run(input, { connection }) {
        const issue = await ops.getIssue(connection.api, input.issue);
        const [tags, latest] = await Promise.all([
          ops.issueTags(connection.api, {
            issueId: issue.id,
            environments: input.environments,
            limit: 3,
          }),
          ops
            .getEvent(connection.api, {
              issueId: issue.id,
              eventId: "latest",
              environments: input.environments,
            })
            .catch((error: unknown) =>
              error instanceof SentryError ? null : Promise.reject(error),
            ),
        ]);
        const show = connection.record.showPiiToAgents;
        return {
          issue: {
            ...compactIssue(issue),
            firstRelease: issue.firstRelease ?? undefined,
            lastRelease: issue.lastRelease ?? undefined,
            numComments: issue.numComments,
            statusDetails: Object.keys(issue.statusDetails).length
              ? issue.statusDetails
              : undefined,
          },
          tags: Object.fromEntries(
            tags.map((tag) => [
              tag.key,
              {
                distinctValues: tag.totalValues,
                top: tag.topValues.map((value) => ({
                  value: isUserTag(tag.key) && !show ? MASK : value.value,
                  count: value.count,
                })),
              },
            ]),
          ),
          latestEvent: latest ? eventForAgent(latest, show) : null,
        };
      },
    }),
    define(deps, {
      name: "sentry_list_issue_events",
      title: "List events of a Sentry issue",
      description:
        "Events of one issue, newest first (id, time, message, release, environment, user, tags). `query` filters with Sentry search syntax. At most 200.",
      inputSchema: {
        connection: connectionInput,
        issue: issueInput,
        query: z.string().optional(),
        environments: environmentsInput,
        statsPeriod: periodInput,
        start_ms: startInput,
        end_ms: endInput,
        limit: z.number().int().positive().optional().describe("Default 50, at most 200."),
        cursor: z.string().optional(),
      },
      async run(input, ctx) {
        const filter = await filterOf(input, ctx);
        const limit = Math.min(input.limit ?? 50, MAX_EVENTS);
        let cursor = input.cursor;
        const rows = [];
        let next: string | null = null;
        while (rows.length < limit) {
          const page = await ops.issueEvents(ctx.connection.api, {
            issueId: input.issue,
            query: input.query,
            environments: filter.environments,
            statsPeriod: filter.statsPeriod,
            start_ms: filter.start_ms,
            end_ms: filter.end_ms,
            cursor,
            limit: Math.min(100, limit - rows.length),
          });
          rows.push(...page.events);
          next = page.nextCursor;
          if (!next) break;
          cursor = next;
        }
        return {
          events: rows.map((event) => ({
            eventId: event.eventId,
            dateCreated_ms: event.dateCreated_ms,
            message: event.message || event.title,
            release: event.release ?? undefined,
            environment: event.environment ?? undefined,
            user: event.user ?? undefined,
            tags: event.tags,
          })),
          nextCursor: next,
          truncated: next !== null,
          ...(next ? { hint: "More events: pass nextCursor as cursor or narrow the query." } : {}),
        };
      },
    }),
    define(deps, {
      name: "sentry_get_event",
      title: "Get a Sentry event",
      description:
        "One event in full: exception chain with frames (at most 30, code context for in-app frames), breadcrumbs, contexts (browser, OS, runtime, trace), tags, user, request. With `issue`, eventId may be latest (default), oldest, recommended or an id; without, pass `project` and the 32-character eventId.",
      inputSchema: {
        connection: connectionInput,
        issue: issueInput.optional(),
        project: z.string().optional().describe("Project slug, for an eventId without an issue."),
        eventId: z.string().optional(),
        breadcrumbs: z
          .number()
          .int()
          .positive()
          .optional()
          .describe("Last N breadcrumbs (default 50)."),
      },
      async run(input, { connection }) {
        const event = await ops.getEvent(connection.api, {
          issueId: input.issue,
          projectSlug: input.project,
          eventId: input.eventId,
        });
        return {
          event: eventForAgent(
            event,
            connection.record.showPiiToAgents,
            Math.min(input.breadcrumbs ?? 50, 100),
          ),
        };
      },
    }),
    define(deps, {
      name: "sentry_issue_tag_values",
      title: "Tag values of a Sentry issue",
      description:
        "How an issue's events spread over one tag (browser, os, release, environment, url, server_name, custom tags): value, count, first/last seen.",
      inputSchema: {
        connection: connectionInput,
        issue: issueInput,
        key: z.string().min(1).describe("Tag key, e.g. browser, release, environment."),
        environments: environmentsInput,
        limit: z.number().int().positive().optional().describe("Default 25, at most 100."),
      },
      async run(input, { connection }) {
        const { values, nextCursor } = await ops.issueTagValues(connection.api, {
          issueId: input.issue,
          key: input.key,
          environments: input.environments,
          limit: Math.min(input.limit ?? 25, 100),
        });
        const masked = isUserTag(input.key) && !connection.record.showPiiToAgents;
        return {
          key: input.key,
          values: values.map((value) => ({
            value: masked ? MASK : value.value,
            count: value.count,
            firstSeen_ms: value.firstSeen_ms,
            lastSeen_ms: value.lastSeen_ms,
          })),
          truncated: nextCursor !== null,
        };
      },
    }),
    define(deps, {
      name: "sentry_search_events",
      title: "Query Sentry events or spans",
      description:
        "Count, group and list events like Sentry Explore/Discover. dataset: spans (default; fields like span.op, span.description, span.duration, transaction, trace, project), errors (error.type, message, release, user.email…), transactions. fields mix columns and aggregates: ['span.op','count()','p95(span.duration)']; columns next to aggregates group by them. `query` uses Sentry search syntax; sort like -count(). At most 200 rows. Set yAxis instead of reading rows to get a time series.",
      inputSchema: {
        ...filterShape,
        dataset: z.string().optional(),
        fields: z.array(z.string()).min(1),
        query: z.string().optional(),
        sort: z.string().optional(),
        limit: z.number().int().positive().optional().describe("Default 50, at most 200."),
        yAxis: z
          .array(z.string())
          .optional()
          .describe("Aggregates for a time series instead of a table, e.g. ['count()']."),
        interval: z.string().optional().describe("Time series bucket: 1m, 5m, 1h, 1d."),
      },
      async run(input, ctx) {
        const filter = await filterOf(input, ctx);
        if (input.yAxis?.length) {
          const groupBy = input.fields.filter((field) => !field.includes("("));
          const stats = await ops.exploreStats(ctx.connection.api, {
            ...filter,
            dataset: input.dataset,
            yAxis: input.yAxis,
            query: input.query,
            interval: input.interval,
            groupBy: groupBy.length ? groupBy : undefined,
            topEvents: groupBy.length ? 5 : undefined,
            sort: input.sort,
          });
          return {
            series: stats.series.map((series) => ({
              label: series.label,
              total: series.points.reduce((sum, point) => sum + (point.v ?? 0), 0),
              points: series.points.map((point) => [point.t_ms, point.v]),
            })),
            interval_ms: stats.interval_ms,
          };
        }
        const limit = Math.min(input.limit ?? 50, MAX_EVENTS);
        const rows: Record<string, string | number | null>[] = [];
        let columns: { name: string; type: string; unit: string | null }[] = [];
        let cursor: string | undefined;
        let next: string | null = null;
        while (rows.length < limit) {
          const page = await ops.exploreQuery(ctx.connection.api, {
            ...filter,
            dataset: input.dataset,
            fields: input.fields,
            query: input.query,
            sort: input.sort,
            limit: Math.min(100, limit - rows.length),
            cursor,
          });
          columns = page.table.columns;
          rows.push(...page.table.rows);
          next = page.nextCursor;
          if (!next || page.table.rows.length === 0) break;
          cursor = next;
        }
        const capped = cap(rows, limit, "More rows: narrow the query or add a group-by aggregate.");
        return {
          dataset: input.dataset ?? "spans",
          columns,
          rows: capped.rows,
          truncated: capped.truncated || next !== null,
          ...(capped.truncated || next ? { hint: "More rows match: narrow the query." } : {}),
        };
      },
    }),
    define(deps, {
      name: "sentry_get_trace",
      title: "Get a Sentry trace",
      description:
        "The span tree of one trace across projects: op, description, offset and duration per span, errors attached to spans. Cut to 200 spans, keeping error spans and their ancestors.",
      inputSchema: {
        connection: connectionInput,
        traceId: z.string().min(1),
        timestamp_ms: z
          .number()
          .optional()
          .describe("A time inside the trace (speeds the lookup)."),
        maxSpans: z.number().int().positive().optional().describe("Default 200."),
      },
      async run(input, { connection }) {
        const trace = await ops.getTrace(connection.api, {
          traceId: input.traceId,
          timestamp_ms: input.timestamp_ms,
          maxSpans: 10_000,
        });
        const max = Math.min(input.maxSpans ?? MAX_SPANS, MAX_SPANS);
        const spans = pickSpans(trace.spans, max);
        return {
          traceId: trace.traceId,
          start_ms: trace.start_ms,
          duration_ms: trace.duration_ms,
          projects: trace.projects,
          spanCount: trace.spanCount,
          errorCount: trace.errorCount,
          spans: spans.map((span) => compactSpan(span, trace.start_ms)),
          orphanErrors: trace.orphanErrors.length ? trace.orphanErrors : undefined,
          truncated: trace.truncated || spans.length < trace.spans.length,
          webUrl: trace.webUrl,
        };
      },
    }),
    define(deps, {
      name: "sentry_list_releases",
      title: "List Sentry releases",
      description:
        "Releases, newest first: version, date, new issues, commits, authors, last deploy, and per project adoption and crash-free sessions/users when Sentry has session data.",
      inputSchema: {
        connection: connectionInput,
        projects: projectsInput,
        environments: environmentsInput,
        statsPeriod: periodInput,
        query: z.string().optional().describe("Version substring."),
        limit: z.number().int().positive().optional().describe("Default 25, at most 100."),
      },
      async run(input, ctx) {
        const { releases, nextCursor } = await ops.listReleases(ctx.connection.api, {
          ...(await filterOf(input, ctx)),
          query: input.query,
          limit: Math.min(input.limit ?? 25, 100),
        });
        return { releases: releases.map(compactRelease), truncated: nextCursor !== null };
      },
    }),
    define(deps, {
      name: "sentry_get_release",
      title: "Get a Sentry release",
      description:
        "One release: commits, deploys, issues first seen in it, and health (adoption, crash-free) for `project`.",
      inputSchema: {
        connection: connectionInput,
        version: z.string().min(1),
        project: z.string().optional().describe("Project slug for release health."),
      },
      async run(input, ctx) {
        const project = input.project ? (await ctx.projectIds([input.project]))?.[0] : undefined;
        const detail = await ops.getRelease(ctx.connection.api, {
          version: input.version,
          project,
        });
        return {
          release: compactRelease(detail.release),
          commits: detail.commits.slice(0, 50),
          deploys: detail.deploys,
          newIssues: detail.newIssues.map(compactIssue),
          truncated: detail.commits.length > 50,
        };
      },
    }),
    define(deps, {
      name: "sentry_list_alerts",
      title: "List Sentry alerts and monitors",
      description:
        "Alerts (notification rules) and monitors (metric, uptime, cron and error detectors) with whether each is firing (state triggered) and the issue it opened.",
      inputSchema: { connection: connectionInput, projects: projectsInput },
      async run(input, ctx) {
        const result = await ops.listAlerts(ctx.connection.api, {
          projects: await ctx.projectIds(input.projects),
        });
        const shape = (rule: (typeof result.alerts)[number]) => ({
          id: rule.id,
          kind: rule.kind,
          type: rule.type ?? undefined,
          name: rule.name,
          state: rule.state,
          enabled: rule.enabled,
          projects: rule.projects.length ? rule.projects : undefined,
          summary: rule.summary || undefined,
          lastTriggered_ms: rule.lastTriggered_ms,
          openIssue: rule.openIssue ?? undefined,
          webUrl: rule.webUrl,
        });
        return {
          firing: result.monitors.filter((rule) => rule.state === "triggered").map(shape),
          alerts: result.alerts.map(shape),
          monitors: result.monitors.map(shape),
        };
      },
    }),
    define(deps, {
      name: "sentry_list_crons",
      title: "List Sentry cron monitors",
      description:
        "Cron monitors with schedule, status per environment and the last check-ins (ok, error, missed, timeout).",
      inputSchema: {
        connection: connectionInput,
        projects: projectsInput,
        environments: environmentsInput,
        checkins: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("Recent check-ins per monitor (default 5)."),
      },
      async run(input, ctx) {
        const monitors = await ops.listCrons(ctx.connection.api, {
          projects: await ctx.projectIds(input.projects),
          environments: input.environments,
        });
        const count = Math.min(input.checkins ?? 5, 20);
        const withCheckins = await Promise.all(
          monitors.slice(0, 50).map(async (monitor) => {
            const recent =
              count > 0
                ? await ops
                    .cronCheckins(ctx.connection.api, {
                      projectSlug: monitor.project.slug,
                      monitorSlug: monitor.slug,
                      environments: input.environments,
                      statsPeriod: "7d",
                      limit: count,
                    })
                    .then((result) => result.checkins)
                    .catch(() => [])
                : [];
            return {
              slug: monitor.slug,
              name: monitor.name,
              project: monitor.project.slug,
              status: monitor.status,
              isMuted: monitor.isMuted || undefined,
              schedule: monitor.schedule,
              scheduleType: monitor.scheduleType,
              timezone: monitor.timezone,
              environments: monitor.environments,
              lastCheckins: recent.map((checkin) => ({
                status: checkin.status,
                environment: checkin.environment,
                t_ms: checkin.dateCreated_ms,
                duration_ms: checkin.duration_ms,
              })),
              webUrl: monitor.webUrl,
            };
          }),
        );
        return { monitors: withCheckins, truncated: monitors.length > 50 };
      },
    }),
    define(deps, {
      name: "sentry_list_replays",
      title: "List Sentry session replays",
      description:
        "Session replays (list and links only; replays cannot be played here): user, start, duration, errors, rage clicks, first URL, browser, OS.",
      inputSchema: {
        ...filterShape,
        query: z.string().optional(),
        limit: z.number().int().positive().optional().describe("Default 25, at most 100."),
      },
      async run(input, ctx) {
        const projects = await ops.listProjects(ctx.connection.api).catch(() => []);
        const { replays, nextCursor } = await ops.listReplays(
          ctx.connection.api,
          {
            ...(await filterOf(input, ctx)),
            query: input.query,
            limit: Math.min(input.limit ?? 25, 100),
          },
          new Map(projects.map((project) => [project.id, project.slug])),
        );
        return {
          replays: replays.map((replay) => ({
            id: replay.id,
            user: replay.user,
            project: replay.project,
            startedAt_ms: replay.startedAt_ms,
            duration_ms: replay.duration_ms,
            countErrors: replay.countErrors,
            countRageClicks: replay.countRageClicks,
            url: replay.url,
            browser: replay.browser,
            os: replay.os,
            webUrl: replay.webUrl,
          })),
          truncated: nextCursor !== null,
        };
      },
    }),
  ];
}

function compactRelease(release: SentryRelease) {
  return {
    version: release.version,
    dateCreated_ms: release.dateCreated_ms,
    newIssues: release.newGroups,
    commits: release.commitCount,
    authors: release.authors.length ? release.authors : undefined,
    lastDeploy: release.lastDeploy ?? undefined,
    projects: release.projects.map((project) => ({
      slug: project.slug,
      newIssues: project.newGroups,
      adoption: project.sessionsAdoption ?? project.adoption ?? undefined,
      crashFreeSessions: project.crashFreeSessions ?? undefined,
      crashFreeUsers: project.crashFreeUsers ?? undefined,
    })),
    webUrl: release.webUrl,
  };
}

const ACTIONS = [
  "resolve",
  "resolve_in_next_release",
  "ignore",
  "unresolve",
  "assign",
  "unassign",
  "bookmark",
  "unbookmark",
] as const;

function updateFor(input: {
  action: (typeof ACTIONS)[number];
  assignee?: string;
  ignoreUntilEscalating?: boolean;
  ignoreDuration_min?: number;
}): ops.IssueUpdate {
  switch (input.action) {
    case "resolve":
      return { status: "resolved" };
    case "resolve_in_next_release":
      return { status: "resolvedInNextRelease" };
    case "ignore":
      return {
        status: "ignored",
        ignoreUntilEscalating: input.ignoreUntilEscalating,
        ignoreDuration_min: input.ignoreDuration_min,
      };
    case "unresolve":
      return { status: "unresolved" };
    case "assign":
      if (!input.assignee?.trim())
        throw new ToolFailure("assign needs assignee: a username, email, user:<id> or team:<id>");
      return { assignedTo: input.assignee.trim() };
    case "unassign":
      return { assignedTo: "" };
    case "bookmark":
      return { isBookmarked: true };
    case "unbookmark":
      return { isBookmarked: false };
  }
}

function describeAction(input: { action: string; assignee?: string; ignoreDuration_min?: number }) {
  switch (input.action) {
    case "resolve":
      return "Resolve";
    case "resolve_in_next_release":
      return "Resolve in the next release";
    case "ignore":
      return input.ignoreDuration_min ? `Archive for ${input.ignoreDuration_min} min` : "Archive";
    case "unresolve":
      return "Unresolve";
    case "assign":
      return `Assign to ${input.assignee ?? "?"}`;
    case "unassign":
      return "Unassign";
    case "bookmark":
      return "Bookmark";
    default:
      return "Remove the bookmark of";
  }
}

function writeTools(deps: SentryAgentToolDependencies): JAgentDeskToolDefinition[] {
  return [
    define(deps, {
      name: "sentry_update_issue",
      title: "Triage Sentry issues",
      description:
        "Resolve, resolve in the next release, ignore (archive; until escalating by default, or for ignoreDuration_min), unresolve, assign/unassign, or bookmark one or more issues. Nothing is deleted.",
      inputSchema: {
        connection: connectionInput,
        issues: z.array(z.string().min(1)).min(1).max(25).describe("Issue ids or short ids."),
        action: z.enum(ACTIONS),
        assignee: z
          .string()
          .optional()
          .describe("For assign: username, email, user:<id> or team:<id>."),
        ignoreUntilEscalating: z.boolean().optional(),
        ignoreDuration_min: z.number().int().positive().optional(),
      },
      permission: (input, { record }) => ({
        title: `${describeAction(input)} Sentry issue${input.issues.length > 1 ? "s" : ""} ${input.issues.join(", ")}`,
        description: `In ${record.organization?.slug ?? "?"} on ${record.name} (${record.url})`,
      }),
      async run(input, { connection }) {
        const issues = await ops.updateIssues(connection.api, input.issues, updateFor(input));
        return { updated: issues.map(compactIssue) };
      },
    }),
    define(deps, {
      name: "sentry_add_issue_comment",
      title: "Comment on a Sentry issue",
      description: "Add a comment (note) to an issue's activity.",
      inputSchema: {
        connection: connectionInput,
        issue: issueInput,
        text: z.string().min(1).max(5000),
      },
      permission: (input, { record }) => ({
        title: `Comment on Sentry issue ${input.issue}`,
        description: `${input.text.slice(0, 200)}${input.text.length > 200 ? "…" : ""} — in ${record.organization?.slug ?? "?"} on ${record.name}`,
      }),
      async run(input, { connection }) {
        const activity = await ops.addComment(connection.api, input.issue, input.text);
        return { comment: { id: activity.id, date_ms: activity.date_ms } };
      },
    }),
  ];
}

export function createSentryAgentTools(
  deps: SentryAgentToolDependencies,
): JAgentDeskToolDefinition[] {
  return [...readTools(deps), ...(deps.includeWrites ? writeTools(deps) : [])];
}

/** Whether any connection may triage (decides the write group at catalog build). */
export function anyTriageConnection(service: SentryService): boolean {
  return service.records().some((record) => record.access === "can_triage");
}
