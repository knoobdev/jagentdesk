import { z } from "zod";

// Wire schemas for the Sentry built-in (spec 44, ADR-0070). Names follow docs/rpc-namespacing.md:
// `sentry.<noun>.<verb>.request|response`; pushes have no direction suffix. The contract is
// documented for the cockpit in docs/sentry.md.
//
// Every DTO is an allowlist the daemon fills field by field from Sentry `/api/0/` responses.
// Auth tokens, refresh tokens and OAuth client secrets travel only inbound (save requests) and
// never appear on a response or push. Status, level, kind and error-code fields are plain strings
// so a newer daemon can add a value without breaking older apps; the documented values are listed
// next to each field. Timestamps are epoch milliseconds (`_ms`); durations are milliseconds.

// Entity schemas are typed `z.ZodType<Name>` so the session message unions reference the type by
// name in declarations; inlined, the outbound union exceeds what TypeScript will serialize
// (TS7056).

// ── shared ──────────────────────────────────────────────────────────────

/**
 * Error codes the UI branches on: `no_connection`, `no_organization` (pick one first),
 * `not_found`, `invalid_input`, `sign_in_again` (OAuth token expired and could not refresh),
 * `unauthorized` (auth token rejected), `forbidden` (scope or role does not allow it),
 * `read_only` (needs a `Can triage` connection), `unreachable`, `unsupported` (this Sentry version
 * lacks the API), `rate_limited`, `sentry_error`, `cancelled`, `timeout`.
 */
const errorFields = {
  requestId: z.string(),
  error: z.string().nullable(),
  errorCode: z.string().nullable(),
};

function request<T extends string, S extends z.ZodRawShape>(type: T, shape: S) {
  return z.object({ type: z.literal(type), requestId: z.string(), ...shape });
}

function response<T extends string, S extends z.ZodRawShape>(type: T, shape: S) {
  return z.object({ type: z.literal(type), payload: z.object({ ...errorFields, ...shape }) });
}

/** Omitted or null: the host's Default connection. */
const connectionField = { connectionId: z.string().nullable().optional() };

/**
 * The page filter of every data request (the cockpit's top bar): projects (numeric ids, empty =
 * all the user can see), environments (empty = all), and either a relative `statsPeriod`
 * (`1h`, `24h`, `7d`, `14d`, `30d`, `90d`) or an absolute `start_ms`/`end_ms`. Neither → `24h`
 * (`14d` for issues).
 */
const pageFilterFields = {
  projects: z.array(z.number()).optional(),
  environments: z.array(z.string()).optional(),
  statsPeriod: z.string().optional(),
  start_ms: z.number().optional(),
  end_ms: z.number().optional(),
};

/** Sentry pagination: pass `nextCursor` back as `cursor`. */
const cursorFields = {
  cursor: z.string().optional(),
  limit: z.number().int().optional(),
};

export const SentryStringMapSchema = z.record(z.string(), z.string());
const SentryPointObject = z.object({ t_ms: z.number(), v: z.number().nullable() });
export type SentryPoint = z.infer<typeof SentryPointObject>;
export const SentryPointSchema: z.ZodType<SentryPoint> = SentryPointObject;

const SentryProjectRefObject = z.object({
  id: z.string(),
  slug: z.string(),
  name: z.string(),
  platform: z.string().nullable(),
});
export type SentryProjectRef = z.infer<typeof SentryProjectRefObject>;
export const SentryProjectRefSchema: z.ZodType<SentryProjectRef> = SentryProjectRefObject;

/** A user or team: `type` is `user` | `team`. `actor` is what assignment sends back. */
const SentryActorObject = z.object({
  type: z.string(),
  id: z.string(),
  name: z.string(),
  /** `user:<id>` or `team:<id>`, the value `issues.update` takes for `assignedTo`. */
  actor: z.string(),
  email: z.string().nullable(),
  avatarUrl: z.string().nullable(),
});
export type SentryActor = z.infer<typeof SentryActorObject>;
export const SentryActorSchema: z.ZodType<SentryActor> = SentryActorObject;

// ── connections ─────────────────────────────────────────────────────────

const SentryOrganizationRefObject = z.object({
  id: z.string(),
  slug: z.string(),
  name: z.string(),
});
export type SentryOrganizationRef = z.infer<typeof SentryOrganizationRefObject>;
export const SentryOrganizationRefSchema: z.ZodType<SentryOrganizationRef> =
  SentryOrganizationRefObject;

const SentryConnectionObject = z.object({
  id: z.string(), // `sty_…`
  name: z.string(),
  /** Base URL without a trailing slash (`https://sentry.io`, `https://sentry.example.org`). */
  url: z.string(),
  /** `browser` (Sign in with browser, OAuth) or `token` (pasted auth token). */
  authMethod: z.string(),
  /** Null until an organization is picked (`status` is then `needs_organization`). */
  organization: SentryOrganizationRefSchema.nullable(),
  /** `read_only` | `can_triage`; null until the first successful check. */
  access: z.string().nullable(),
  /** Convenience: `access === "can_triage"`. Hide every write action when false. */
  canTriage: z.boolean(),
  /** Member role in the organization (`member`, `admin`, `manager`, `owner`, …). */
  orgRole: z.string().nullable(),
  /** Scopes stored on the token (`org:read`, `event:write`, …). */
  scopes: z.array(z.string()),
  /**
   * `connected` | `needs_organization` | `sign_in_again` (OAuth: expired/revoked or never signed
   * in) | `unauthorized` (auth token rejected) | `unreachable` | `checking`.
   */
  status: z.string(),
  isDefault: z.boolean(),
  /** Email or name of the Sentry user the token belongs to. */
  identity: z.string().nullable(),
  /** When false (default) agent results mask user email/IP/request bodies (ADR-0070 §4). */
  showPiiToAgents: z.boolean(),
  lastError: z.string().nullable(),
  lastCheckedAt_ms: z.number().nullable(),
  createdAt_ms: z.number(),
});
export type SentryConnection = z.infer<typeof SentryConnectionObject>;
export const SentryConnectionSchema: z.ZodType<SentryConnection> = SentryConnectionObject;

export const SentryConnectionInputSchema = z.object({
  /** Empty on create; the daemon assigns `sty_…`. */
  id: z.string(),
  name: z.string().min(1),
  url: z.string().min(1),
  authMethod: z.string(),
  /** `token` only: undefined keeps the stored token, a string replaces it. */
  token: z.string().optional(),
  /** Organization slug; undefined keeps the current one. */
  organization: z.string().optional(),
  showPiiToAgents: z.boolean().optional(),
});
export type SentryConnectionInput = z.infer<typeof SentryConnectionInputSchema>;

const connectionsPayload = {
  connections: z.array(SentryConnectionSchema),
  defaultId: z.string().nullable(),
};

export const SentryConnectionsListRequestSchema = request("sentry.connections.list.request", {});
export const SentryConnectionsListResponseSchema = response(
  "sentry.connections.list.response",
  connectionsPayload,
);
export const SentryConnectionsSaveRequestSchema = request("sentry.connections.save.request", {
  connection: SentryConnectionInputSchema,
});
export const SentryConnectionsSaveResponseSchema = response("sentry.connections.save.response", {
  connection: SentryConnectionSchema.nullable(),
});
export const SentryConnectionsDeleteRequestSchema = request("sentry.connections.delete.request", {
  id: z.string(),
});
export const SentryConnectionsDeleteResponseSchema = response(
  "sentry.connections.delete.response",
  {},
);
export const SentryConnectionsSetDefaultRequestSchema = request(
  "sentry.connections.set_default.request",
  { id: z.string() },
);
export const SentryConnectionsSetDefaultResponseSchema = response(
  "sentry.connections.set_default.response",
  {},
);
/** Re-reads scopes, user and role; updates `status`. */
export const SentryConnectionsCheckRequestSchema = request("sentry.connections.check.request", {
  id: z.string(),
});
export const SentryConnectionsCheckResponseSchema = response("sentry.connections.check.response", {
  connection: SentryConnectionSchema.nullable(),
});
/** Organizations the connection's token can see (the "Organization" picker). */
export const SentryConnectionsOrganizationsRequestSchema = request(
  "sentry.connections.organizations.request",
  { id: z.string() },
);
export const SentryConnectionsOrganizationsResponseSchema = response(
  "sentry.connections.organizations.response",
  { organizations: z.array(SentryOrganizationRefSchema) },
);

// ── sign in with browser (OAuth) ────────────────────────────────────────

/** The API Application registered for one Sentry URL. The secret never comes back. */
const SentryOAuthAppObject = z.object({
  url: z.string(),
  /** A Client ID is stored for this URL. */
  configured: z.boolean(),
  clientId: z.string().nullable(),
  hasClientSecret: z.boolean(),
  /** Register exactly this in the app's "Authorized Redirect URIs" (no port: any loopback port). */
  redirectUri: z.string(),
  /** Sentry's "API Applications" settings page, for the guided "Create a Sentry app" step. */
  applicationsUrl: z.string(),
});
export type SentryOAuthApp = z.infer<typeof SentryOAuthAppObject>;
export const SentryOAuthAppSchema: z.ZodType<SentryOAuthApp> = SentryOAuthAppObject;

export const SentryOAuthAppGetRequestSchema = request("sentry.oauth_app.get.request", {
  url: z.string().min(1),
});
export const SentryOAuthAppGetResponseSchema = response("sentry.oauth_app.get.response", {
  app: SentryOAuthAppSchema.nullable(),
});
export const SentryOAuthAppSaveRequestSchema = request("sentry.oauth_app.save.request", {
  url: z.string().min(1),
  clientId: z.string().min(1),
  /** Undefined keeps the stored secret; "" removes it (public client). */
  clientSecret: z.string().optional(),
});
export const SentryOAuthAppSaveResponseSchema = response("sentry.oauth_app.save.response", {
  app: SentryOAuthAppSchema.nullable(),
});
export const SentryOAuthAppDeleteRequestSchema = request("sentry.oauth_app.delete.request", {
  url: z.string().min(1),
});
export const SentryOAuthAppDeleteResponseSchema = response("sentry.oauth_app.delete.response", {});

/**
 * Starts "Sign in with browser" for a `browser` connection. The client opens `openUrl` in the
 * system browser (desktop: the Electron bridge) and waits for `sentry.auth.browser.finished`.
 * `mode` is `device` (RFC 8628 device grant; `userCode` is shown so the user can compare it) or
 * `loopback` (authorization code + PKCE with a one-shot 127.0.0.1 callback on the daemon).
 */
export const SentryAuthBrowserStartRequestSchema = request("sentry.auth.browser_start.request", {
  id: z.string(),
});
export const SentryAuthBrowserStartResponseSchema = response("sentry.auth.browser_start.response", {
  flowId: z.string().nullable(),
  mode: z.string().nullable(),
  openUrl: z.string().nullable(),
  userCode: z.string().nullable(),
  expiresAt_ms: z.number().nullable(),
});
export const SentryAuthBrowserCancelRequestSchema = request("sentry.auth.browser_cancel.request", {
  flowId: z.string(),
});
export const SentryAuthBrowserCancelResponseSchema = response(
  "sentry.auth.browser_cancel.response",
  {},
);
/** Forgets the stored token; status becomes `sign_in_again` (OAuth) or `unauthorized` (token). */
export const SentryAuthSignOutRequestSchema = request("sentry.auth.sign_out.request", {
  id: z.string(),
});
export const SentryAuthSignOutResponseSchema = response("sentry.auth.sign_out.response", {
  connection: SentryConnectionSchema.nullable(),
});

// ── projects, environments, people ──────────────────────────────────────

const SentryProjectObject = SentryProjectRefObject.extend({
  isMember: z.boolean(),
  hasAccess: z.boolean(),
  teams: z.array(z.string()),
  environments: z.array(z.string()),
  firstEvent_ms: z.number().nullable(),
  webUrl: z.string(),
});
export type SentryProject = z.infer<typeof SentryProjectObject>;
export const SentryProjectSchema: z.ZodType<SentryProject> = SentryProjectObject;

export const SentryProjectsListRequestSchema = request("sentry.projects.list.request", {
  ...connectionField,
});
export const SentryProjectsListResponseSchema = response("sentry.projects.list.response", {
  projects: z.array(SentryProjectSchema),
});
export const SentryEnvironmentsListRequestSchema = request("sentry.environments.list.request", {
  ...connectionField,
  projects: z.array(z.number()).optional(),
});
export const SentryEnvironmentsListResponseSchema = response("sentry.environments.list.response", {
  environments: z.array(z.string()),
});
/** Users and teams an issue can be assigned to. */
export const SentryAssigneesListRequestSchema = request("sentry.assignees.list.request", {
  ...connectionField,
});
export const SentryAssigneesListResponseSchema = response("sentry.assignees.list.response", {
  users: z.array(SentryActorSchema),
  teams: z.array(SentryActorSchema),
});

// ── issues ──────────────────────────────────────────────────────────────

const SentryIssueObject = z.object({
  id: z.string(),
  shortId: z.string(),
  title: z.string(),
  culprit: z.string(),
  /** `fatal` | `error` | `warning` | `info` | `debug` | `sample`. */
  level: z.string(),
  /** `unresolved` | `resolved` | `ignored` (Archived) | `reprocessing` | `pending_deletion`. */
  status: z.string(),
  /** `ongoing` | `new` | `regressed` | `escalating` | `archived_until_escalating` | … or null. */
  substatus: z.string().nullable(),
  /** `high` | `medium` | `low` or null (older Sentry). */
  priority: z.string().nullable(),
  isUnhandled: z.boolean(),
  isBookmarked: z.boolean(),
  hasSeen: z.boolean(),
  /** `error` | `default` | `csp` | `transaction` | …; issue category from `issueCategory`. */
  type: z.string(),
  issueCategory: z.string().nullable(),
  /** Exception type and value, or the message, as Sentry derives the title. */
  metadataType: z.string().nullable(),
  metadataValue: z.string().nullable(),
  filename: z.string().nullable(),
  function: z.string().nullable(),
  project: SentryProjectRefSchema,
  count: z.number(),
  userCount: z.number(),
  firstSeen_ms: z.number().nullable(),
  lastSeen_ms: z.number().nullable(),
  assignedTo: SentryActorSchema.nullable(),
  numComments: z.number(),
  /** The small bar chart: `24h` (hourly) or `14d` (daily) per `groupStatsPeriod`. */
  stats: z.array(SentryPointSchema),
  webUrl: z.string(),
});
export type SentryIssue = z.infer<typeof SentryIssueObject>;
export const SentryIssueSchema: z.ZodType<SentryIssue> = SentryIssueObject;

/**
 * Issue stream. `query` is Sentry search syntax (`is:unresolved level:error release:1.2`). Tabs map
 * to queries: Unresolved `is:unresolved`, For Review `is:unresolved is:for_review`, Regressed
 * `is:regressed`, Escalating `is:escalating`, Archived `is:archived`. `sort`: `date` (Last Seen,
 * default), `new` (First Seen), `freq` (Events), `user` (Users), `trends`, `inbox`.
 */
export const SentryIssuesListRequestSchema = request("sentry.issues.list.request", {
  ...connectionField,
  ...pageFilterFields,
  ...cursorFields,
  query: z.string().optional(),
  sort: z.string().optional(),
  /** `24h` (default) | `14d` | `""` (no stats). */
  groupStatsPeriod: z.string().optional(),
});
export const SentryIssuesListResponseSchema = response("sentry.issues.list.response", {
  issues: z.array(SentryIssueSchema),
  nextCursor: z.string().nullable(),
  /** `X-Hits` when Sentry sends it. */
  total: z.number().nullable(),
});
/** Tab counts: one number per query (`issues-count`). */
export const SentryIssuesCountRequestSchema = request("sentry.issues.count.request", {
  ...connectionField,
  ...pageFilterFields,
  queries: z.array(z.string()),
});
export const SentryIssuesCountResponseSchema = response("sentry.issues.count.response", {
  counts: z.record(z.string(), z.number()),
});

export const SentryTagTopValueSchema = z.object({
  value: z.string(),
  name: z.string(),
  count: z.number(),
  firstSeen_ms: z.number().nullable(),
  lastSeen_ms: z.number().nullable(),
});
const SentryIssueTagObject = z.object({
  key: z.string(),
  name: z.string(),
  totalValues: z.number(),
  topValues: z.array(SentryTagTopValueSchema),
});
export type SentryIssueTag = z.infer<typeof SentryIssueTagObject>;
export const SentryIssueTagSchema: z.ZodType<SentryIssueTag> = SentryIssueTagObject;

const SentryActivityObject = z.object({
  id: z.string(),
  /** `note` | `set_resolved` | `set_ignored` | `set_unresolved` | `assigned` | `first_seen` | … */
  type: z.string(),
  user: z.string().nullable(),
  date_ms: z.number(),
  /** Comment text for `note`; a short summary for other types. */
  text: z.string(),
});
export type SentryActivity = z.infer<typeof SentryActivityObject>;
export const SentryActivitySchema: z.ZodType<SentryActivity> = SentryActivityObject;

const SentryIssueDetailObject = SentryIssueObject.extend({
  firstRelease: z.string().nullable(),
  lastRelease: z.string().nullable(),
  userReportCount: z.number(),
  seenBy: z.array(z.string()),
  participants: z.array(z.string()),
  /** Hourly counts over 24h and daily counts over 30d. */
  stats24h: z.array(SentryPointSchema),
  stats30d: z.array(SentryPointSchema),
  activity: z.array(SentryActivitySchema),
  /** `inNextRelease`, `inRelease`, `ignoreUntil_ms`, `ignoreCount` … stringified. */
  statusDetails: SentryStringMapSchema,
});
export type SentryIssueDetail = z.infer<typeof SentryIssueDetailObject>;
export const SentryIssueDetailSchema: z.ZodType<SentryIssueDetail> = SentryIssueDetailObject;

export const SentryIssueGetRequestSchema = request("sentry.issue.get.request", {
  ...connectionField,
  /** Numeric id or short id (`PROJ-1A`). */
  issueId: z.string().min(1),
});
export const SentryIssueGetResponseSchema = response("sentry.issue.get.response", {
  issue: SentryIssueDetailSchema.nullable(),
});

const SentryEventRowObject = z.object({
  /** 32-hex event id. */
  eventId: z.string(),
  title: z.string(),
  message: z.string(),
  dateCreated_ms: z.number().nullable(),
  platform: z.string().nullable(),
  /** User display (email/username/id/ip as Sentry shows it). */
  user: z.string().nullable(),
  release: z.string().nullable(),
  environment: z.string().nullable(),
  tags: SentryStringMapSchema,
});
export type SentryEventRow = z.infer<typeof SentryEventRowObject>;
export const SentryEventRowSchema: z.ZodType<SentryEventRow> = SentryEventRowObject;

export const SentryIssueEventsRequestSchema = request("sentry.issue.events.request", {
  ...connectionField,
  ...cursorFields,
  issueId: z.string().min(1),
  query: z.string().optional(),
  environments: z.array(z.string()).optional(),
  statsPeriod: z.string().optional(),
  start_ms: z.number().optional(),
  end_ms: z.number().optional(),
});
export const SentryIssueEventsResponseSchema = response("sentry.issue.events.response", {
  events: z.array(SentryEventRowSchema),
  nextCursor: z.string().nullable(),
});
export const SentryIssueTagsRequestSchema = request("sentry.issue.tags.request", {
  ...connectionField,
  issueId: z.string().min(1),
  environments: z.array(z.string()).optional(),
  /** Top values per key (default 9). */
  limit: z.number().int().optional(),
});
export const SentryIssueTagsResponseSchema = response("sentry.issue.tags.response", {
  tags: z.array(SentryIssueTagSchema),
});
export const SentryIssueTagValuesRequestSchema = request("sentry.issue.tag_values.request", {
  ...connectionField,
  ...cursorFields,
  issueId: z.string().min(1),
  key: z.string().min(1),
  environments: z.array(z.string()).optional(),
  /** `-count` (default) | `-last_seen` | `-first_seen`. */
  sort: z.string().optional(),
});
export const SentryIssueTagValuesResponseSchema = response("sentry.issue.tag_values.response", {
  values: z.array(SentryTagTopValueSchema),
  nextCursor: z.string().nullable(),
});

// ── event detail ────────────────────────────────────────────────────────

const SentryFrameObject = z.object({
  filename: z.string().nullable(),
  absPath: z.string().nullable(),
  module: z.string().nullable(),
  function: z.string().nullable(),
  lineNo: z.number().nullable(),
  colNo: z.number().nullable(),
  inApp: z.boolean(),
  /** Source lines around the frame: `[lineNo, text]`. */
  context: z.array(z.tuple([z.number(), z.string()])),
  /** Local variables, stringified (empty when Sentry did not capture them). */
  vars: SentryStringMapSchema,
  package: z.string().nullable(),
  platform: z.string().nullable(),
});
export type SentryFrame = z.infer<typeof SentryFrameObject>;
export const SentryFrameSchema: z.ZodType<SentryFrame> = SentryFrameObject;

const SentryExceptionObject = z.object({
  type: z.string().nullable(),
  value: z.string().nullable(),
  module: z.string().nullable(),
  /** `mechanism.type` (`generic`, `onunhandledrejection`, …). */
  mechanism: z.string().nullable(),
  handled: z.boolean().nullable(),
  threadId: z.string().nullable(),
  /** Oldest call first, crashing frame last — Sentry's order. */
  frames: z.array(SentryFrameSchema),
  /** More frames existed than the cap. */
  framesOmitted: z.number(),
});
export type SentryException = z.infer<typeof SentryExceptionObject>;
export const SentryExceptionSchema: z.ZodType<SentryException> = SentryExceptionObject;

const SentryBreadcrumbObject = z.object({
  /** `default` | `http` | `navigation` | `error` | `query` | `ui` | `user` | `debug` | … */
  type: z.string(),
  category: z.string().nullable(),
  level: z.string(),
  message: z.string().nullable(),
  timestamp_ms: z.number().nullable(),
  /** Breadcrumb data, values stringified. */
  data: SentryStringMapSchema,
});
export type SentryBreadcrumb = z.infer<typeof SentryBreadcrumbObject>;
export const SentryBreadcrumbSchema: z.ZodType<SentryBreadcrumb> = SentryBreadcrumbObject;

const SentryEventDetailObject = z.object({
  eventId: z.string(),
  issueId: z.string().nullable(),
  projectSlug: z.string(),
  title: z.string(),
  message: z.string(),
  culprit: z.string().nullable(),
  /** `error` | `default` | `transaction` | `csp` | … */
  type: z.string(),
  level: z.string().nullable(),
  platform: z.string().nullable(),
  dateCreated_ms: z.number().nullable(),
  dateReceived_ms: z.number().nullable(),
  release: z.string().nullable(),
  environment: z.string().nullable(),
  dist: z.string().nullable(),
  tags: z.array(z.object({ key: z.string(), value: z.string() })),
  user: SentryStringMapSchema.nullable(),
  /** `browser`, `os`, `device`, `runtime`, `trace`, … each a string map. */
  contexts: z.record(z.string(), SentryStringMapSchema),
  /** Chained exceptions, outermost last (Sentry's order). */
  exceptions: z.array(SentryExceptionSchema),
  /** For message events without an exception: the formatted message. */
  logentry: z.string().nullable(),
  breadcrumbs: z.array(SentryBreadcrumbSchema),
  request: z
    .object({
      url: z.string().nullable(),
      method: z.string().nullable(),
      query: z.string().nullable(),
      headers: SentryStringMapSchema,
      /** Body, stringified and cut at 8 KB. */
      data: z.string().nullable(),
    })
    .nullable(),
  sdk: z.object({ name: z.string().nullable(), version: z.string().nullable() }).nullable(),
  traceId: z.string().nullable(),
  spanId: z.string().nullable(),
  previousEventId: z.string().nullable(),
  nextEventId: z.string().nullable(),
  webUrl: z.string(),
});
export type SentryEventDetail = z.infer<typeof SentryEventDetailObject>;
export const SentryEventDetailSchema: z.ZodType<SentryEventDetail> = SentryEventDetailObject;

/**
 * With `issueId`: `eventId` may be `latest` (default) | `oldest` | `recommended` | an event id, and
 * `previousEventId`/`nextEventId` walk the issue's events. Without `issueId`: `projectSlug` +
 * `eventId` (an event outside any issue, e.g. a transaction).
 */
export const SentryEventGetRequestSchema = request("sentry.event.get.request", {
  ...connectionField,
  issueId: z.string().optional(),
  projectSlug: z.string().optional(),
  eventId: z.string().optional(),
  environments: z.array(z.string()).optional(),
});
export const SentryEventGetResponseSchema = response("sentry.event.get.response", {
  event: SentryEventDetailSchema.nullable(),
});

// ── explore / discover ──────────────────────────────────────────────────

const SentryColumnObject = z.object({
  name: z.string(),
  /** Sentry's field type: `string` | `integer` | `number` | `duration` | `date` | `percentage` | … */
  type: z.string(),
  /** `millisecond`, `byte`, … or null. */
  unit: z.string().nullable(),
});
export type SentryColumn = z.infer<typeof SentryColumnObject>;
export const SentryColumnSchema: z.ZodType<SentryColumn> = SentryColumnObject;

const SentryTableObject = z.object({
  columns: z.array(SentryColumnSchema),
  /** One object per row keyed by column name; values are strings, numbers or null. */
  rows: z.array(z.record(z.string(), z.union([z.string(), z.number(), z.null()]))),
});
export type SentryTable = z.infer<typeof SentryTableObject>;
export const SentryTableSchema: z.ZodType<SentryTable> = SentryTableObject;

const SentrySeriesObject = z.object({
  /** yAxis (`count()`), or the group value for top-N queries. */
  label: z.string(),
  yAxis: z.string(),
  points: z.array(SentryPointSchema),
});
export type SentrySeries = z.infer<typeof SentrySeriesObject>;
export const SentrySeriesSchema: z.ZodType<SentrySeries> = SentrySeriesObject;

/**
 * Table query over a dataset (Explore / Discover, `/events/`). `dataset`: `spans` (Explore,
 * default), `errors`, `transactions`, `discover`, `logs`, `issuePlatform`. `fields` are columns and
 * aggregates (`span.op`, `count()`, `p95(span.duration)`); `sort` is `-count()`.
 */
export const SentryExploreQueryRequestSchema = request("sentry.explore.query.request", {
  ...connectionField,
  ...pageFilterFields,
  ...cursorFields,
  dataset: z.string().optional(),
  fields: z.array(z.string()).min(1),
  query: z.string().optional(),
  sort: z.string().optional(),
});
export const SentryExploreQueryResponseSchema = response("sentry.explore.query.response", {
  table: SentryTableSchema.nullable(),
  nextCursor: z.string().nullable(),
});
/** Time series (`/events-stats/`). With `groupBy` + `topEvents` one series per top group. */
export const SentryExploreStatsRequestSchema = request("sentry.explore.stats.request", {
  ...connectionField,
  ...pageFilterFields,
  dataset: z.string().optional(),
  yAxis: z.array(z.string()).min(1),
  query: z.string().optional(),
  /** `1m`, `5m`, `1h`, `1d` …; default from the window. */
  interval: z.string().optional(),
  groupBy: z.array(z.string()).optional(),
  topEvents: z.number().int().optional(),
  sort: z.string().optional(),
});
export const SentryExploreStatsResponseSchema = response("sentry.explore.stats.response", {
  series: z.array(SentrySeriesSchema),
  interval_ms: z.number().nullable(),
});

// ── traces ──────────────────────────────────────────────────────────────

const SentryTraceRowObject = z.object({
  traceId: z.string(),
  /** Root transaction / span name. */
  name: z.string().nullable(),
  project: z.string().nullable(),
  start_ms: z.number().nullable(),
  end_ms: z.number().nullable(),
  duration_ms: z.number().nullable(),
  numSpans: z.number(),
  numErrors: z.number(),
  numOccurrences: z.number(),
  /** Per-project share of the trace: `{project, sdkName, start_ms, end_ms}`. */
  breakdowns: z.array(
    z.object({
      project: z.string().nullable(),
      sdkName: z.string().nullable(),
      start_ms: z.number(),
      end_ms: z.number(),
    }),
  ),
  webUrl: z.string(),
});
export type SentryTraceRow = z.infer<typeof SentryTraceRowObject>;
export const SentryTraceRowSchema: z.ZodType<SentryTraceRow> = SentryTraceRowObject;

/** Explore → Traces table (`/traces/`). `query` filters spans (`span.op:http.client`). */
export const SentryTracesListRequestSchema = request("sentry.traces.list.request", {
  ...connectionField,
  ...pageFilterFields,
  ...cursorFields,
  query: z.string().optional(),
  /** `-timestamp` (default) | `timestamp`. */
  sort: z.string().optional(),
});
export const SentryTracesListResponseSchema = response("sentry.traces.list.response", {
  traces: z.array(SentryTraceRowSchema),
  nextCursor: z.string().nullable(),
});

export const SentryTraceIssueSchema = z.object({
  issueId: z.string(),
  shortId: z.string().nullable(),
  eventId: z.string(),
  title: z.string(),
  level: z.string(),
  projectSlug: z.string(),
  t_ms: z.number().nullable(),
  /** `error` | `occurrence` (performance issue). */
  kind: z.string(),
});

const SentryTraceSpanObject = z.object({
  spanId: z.string(),
  parentSpanId: z.string().nullable(),
  /** Depth in the tree (root 0); depth-first, children by start time. */
  depth: z.number(),
  op: z.string(),
  description: z.string(),
  name: z.string().nullable(),
  projectSlug: z.string(),
  transaction: z.string().nullable(),
  isTransaction: z.boolean(),
  /** Event id of the segment (transaction) the span belongs to. */
  transactionId: z.string().nullable(),
  start_ms: z.number(),
  duration_ms: z.number(),
  sdkName: z.string().nullable(),
  errors: z.array(SentryTraceIssueSchema),
  occurrences: z.array(SentryTraceIssueSchema),
  measurements: z.record(z.string(), z.number()),
});
export type SentryTraceSpan = z.infer<typeof SentryTraceSpanObject>;
export const SentryTraceSpanSchema: z.ZodType<SentryTraceSpan> = SentryTraceSpanObject;

const SentryTraceDetailObject = z.object({
  traceId: z.string(),
  start_ms: z.number(),
  end_ms: z.number(),
  duration_ms: z.number(),
  projects: z.array(z.string()),
  spanCount: z.number(),
  errorCount: z.number(),
  spans: z.array(SentryTraceSpanSchema),
  /** Errors in the trace not attached to a span. */
  orphanErrors: z.array(SentryTraceIssueSchema),
  /** More spans existed than `maxSpans`. */
  truncated: z.boolean(),
  webUrl: z.string(),
});
export type SentryTraceDetail = z.infer<typeof SentryTraceDetailObject>;
export const SentryTraceDetailSchema: z.ZodType<SentryTraceDetail> = SentryTraceDetailObject;

export const SentryTraceGetRequestSchema = request("sentry.trace.get.request", {
  ...connectionField,
  traceId: z.string().min(1),
  /** Anchors the trace window (Sentry looks ±some hours around it). */
  timestamp_ms: z.number().optional(),
  statsPeriod: z.string().optional(),
  /** Default 2000, at most 10000. */
  maxSpans: z.number().int().optional(),
});
export const SentryTraceGetResponseSchema = response("sentry.trace.get.response", {
  trace: SentryTraceDetailSchema.nullable(),
});
/** Attributes of one span (the span panel), from the spans dataset. */
export const SentrySpanGetRequestSchema = request("sentry.span.get.request", {
  ...connectionField,
  traceId: z.string().min(1),
  spanId: z.string().min(1),
  projectSlug: z.string().optional(),
  statsPeriod: z.string().optional(),
});
export const SentrySpanGetResponseSchema = response("sentry.span.get.response", {
  attributes: SentryStringMapSchema,
});

// ── releases ────────────────────────────────────────────────────────────

export const SentryReleaseProjectSchema = z.object({
  id: z.string(),
  slug: z.string(),
  name: z.string(),
  platform: z.string().nullable(),
  newGroups: z.number(),
  /** Users adoption, percent 0–100, or null when sessions carry no users. */
  adoption: z.number().nullable(),
  /**
   * Sessions adoption, percent 0–100 — what Sentry's Releases page shows with its default
   * "Sessions" display. Optional: added after the first contract.
   */
  sessionsAdoption: z.number().nullable().optional(),
  crashFreeSessions: z.number().nullable(),
  crashFreeUsers: z.number().nullable(),
  sessions: z.number().nullable(),
});

const SentryReleaseObject = z.object({
  version: z.string(),
  shortVersion: z.string(),
  dateCreated_ms: z.number().nullable(),
  dateReleased_ms: z.number().nullable(),
  firstEvent_ms: z.number().nullable(),
  lastEvent_ms: z.number().nullable(),
  newGroups: z.number(),
  commitCount: z.number(),
  deployCount: z.number(),
  authors: z.array(z.string()),
  lastDeploy: z
    .object({ environment: z.string(), dateFinished_ms: z.number().nullable() })
    .nullable(),
  projects: z.array(SentryReleaseProjectSchema),
  webUrl: z.string(),
});
export type SentryRelease = z.infer<typeof SentryReleaseObject>;
export const SentryReleaseSchema: z.ZodType<SentryRelease> = SentryReleaseObject;

const SentryCommitObject = z.object({
  id: z.string(),
  message: z.string(),
  author: z.string().nullable(),
  date_ms: z.number().nullable(),
  repository: z.string().nullable(),
});
export type SentryCommit = z.infer<typeof SentryCommitObject>;
export const SentryCommitSchema: z.ZodType<SentryCommit> = SentryCommitObject;

export const SentryDeploySchema = z.object({
  id: z.string(),
  environment: z.string(),
  name: z.string().nullable(),
  dateStarted_ms: z.number().nullable(),
  dateFinished_ms: z.number().nullable(),
});

export const SentryReleasesListRequestSchema = request("sentry.releases.list.request", {
  ...connectionField,
  ...pageFilterFields,
  ...cursorFields,
  /** Version substring. */
  query: z.string().optional(),
  /** `date` (default) | `sessions` | `users` | `crash_free_sessions` | `crash_free_users` | `adoption`. */
  sort: z.string().optional(),
  /** `open` (default) | `archived`. */
  status: z.string().optional(),
});
export const SentryReleasesListResponseSchema = response("sentry.releases.list.response", {
  releases: z.array(SentryReleaseSchema),
  nextCursor: z.string().nullable(),
});
export const SentryReleaseGetRequestSchema = request("sentry.release.get.request", {
  ...connectionField,
  version: z.string().min(1),
  /** Health numbers for this project id (Sentry needs one project for release health). */
  project: z.number().optional(),
  statsPeriod: z.string().optional(),
});
export const SentryReleaseGetResponseSchema = response("sentry.release.get.response", {
  release: SentryReleaseSchema.nullable(),
  commits: z.array(SentryCommitSchema),
  deploys: z.array(SentryDeploySchema),
  /** Issues first seen in this release (`first-release:<version>`), at most 25. */
  newIssues: z.array(SentryIssueSchema),
});

// ── alerts ──────────────────────────────────────────────────────────────

/**
 * One alert definition. Sentry 26.x: `kind` `workflow` (an "Alert": triggers + actions) or
 * `detector` (a "Monitor": `metric_issue`, `uptime_domain_failure`, `monitor_check_in_failure`,
 * `error`, … in `type`). Older Sentry: `issue_rule` / `metric_rule`.
 */
const SentryAlertRuleObject = z.object({
  id: z.string(),
  kind: z.string(),
  type: z.string().nullable(),
  name: z.string(),
  enabled: z.boolean(),
  /** `triggered` (firing: an open issue/incident) | `ok` | `disabled` | `unknown`. */
  state: z.string(),
  projects: z.array(z.string()),
  environment: z.string().nullable(),
  owner: z.string().nullable(),
  lastTriggered_ms: z.number().nullable(),
  dateCreated_ms: z.number().nullable(),
  /** One-line human summary of conditions/actions as far as the daemon can tell. */
  summary: z.string(),
  /** Linked detectors (workflows) or workflows (detectors). */
  linkedIds: z.array(z.string()),
  /** The open issue a detector raised (firing), if any. */
  openIssue: z
    .object({
      id: z.string(),
      shortId: z.string(),
      title: z.string(),
      status: z.string(),
      lastSeen_ms: z.number().nullable(),
    })
    .nullable(),
  webUrl: z.string(),
});
export type SentryAlertRule = z.infer<typeof SentryAlertRuleObject>;
export const SentryAlertRuleSchema: z.ZodType<SentryAlertRule> = SentryAlertRuleObject;

export const SentryAlertsListRequestSchema = request("sentry.alerts.list.request", {
  ...connectionField,
  projects: z.array(z.number()).optional(),
  query: z.string().optional(),
});
export const SentryAlertsListResponseSchema = response("sentry.alerts.list.response", {
  /** Alerts (workflows / issue rules). */
  alerts: z.array(SentryAlertRuleSchema),
  /** Monitors (detectors / metric rules). */
  monitors: z.array(SentryAlertRuleSchema),
});

export const SentryAlertHistoryEntrySchema = z.object({
  issueId: z.string(),
  shortId: z.string().nullable(),
  title: z.string(),
  count: z.number(),
  lastTriggered_ms: z.number().nullable(),
  eventId: z.string().nullable(),
});
/** Issues that fired an alert, newest first (`workflows/{id}/group-history`). */
export const SentryAlertHistoryRequestSchema = request("sentry.alert.history.request", {
  ...connectionField,
  ...pageFilterFields,
  ...cursorFields,
  alertId: z.string().min(1),
  /** `kind` of the alert row. */
  kind: z.string(),
});
export const SentryAlertHistoryResponseSchema = response("sentry.alert.history.response", {
  entries: z.array(SentryAlertHistoryEntrySchema),
  nextCursor: z.string().nullable(),
});

/** An open/closed period of a monitor (metric incident). */
const SentryIncidentObject = z.object({
  id: z.string(),
  title: z.string(),
  /** `open` | `closed` (26.x open periods) or `warning` | `critical` | `resolved` (older). */
  status: z.string(),
  start_ms: z.number().nullable(),
  end_ms: z.number().nullable(),
  alertId: z.string().nullable(),
  issueId: z.string().nullable(),
  webUrl: z.string(),
});
export type SentryIncident = z.infer<typeof SentryIncidentObject>;
export const SentryIncidentSchema: z.ZodType<SentryIncident> = SentryIncidentObject;

export const SentryIncidentsListRequestSchema = request("sentry.incidents.list.request", {
  ...connectionField,
  ...pageFilterFields,
  ...cursorFields,
  /** A monitor (detector) id; omitted lists every open one the daemon can find. */
  monitorId: z.string().optional(),
});
export const SentryIncidentsListResponseSchema = response("sentry.incidents.list.response", {
  incidents: z.array(SentryIncidentSchema),
  nextCursor: z.string().nullable(),
});

// ── crons ───────────────────────────────────────────────────────────────

const SentryCheckInObject = z.object({
  id: z.string(),
  /** `ok` | `error` | `missed` | `timeout` | `in_progress` | `unknown`. */
  status: z.string(),
  environment: z.string().nullable(),
  dateCreated_ms: z.number().nullable(),
  expectedTime_ms: z.number().nullable(),
  duration_ms: z.number().nullable(),
});
export type SentryCheckIn = z.infer<typeof SentryCheckInObject>;
export const SentryCheckInSchema: z.ZodType<SentryCheckIn> = SentryCheckInObject;

export const SentryMonitorEnvironmentSchema = z.object({
  name: z.string(),
  /** `ok` | `error` | `active` | `disabled` | … */
  status: z.string(),
  isMuted: z.boolean(),
  lastCheckIn_ms: z.number().nullable(),
  nextCheckIn_ms: z.number().nullable(),
});

const SentryCronMonitorObject = z.object({
  id: z.string(),
  slug: z.string(),
  name: z.string(),
  /** `active` | `disabled`. */
  status: z.string(),
  isMuted: z.boolean(),
  project: SentryProjectRefSchema,
  /** `crontab` | `interval`. */
  scheduleType: z.string().nullable(),
  /** `0 * * * *`, or `5 minute` for intervals. */
  schedule: z.string().nullable(),
  timezone: z.string().nullable(),
  checkinMargin_min: z.number().nullable(),
  maxRuntime_min: z.number().nullable(),
  environments: z.array(SentryMonitorEnvironmentSchema),
  webUrl: z.string(),
});
export type SentryCronMonitor = z.infer<typeof SentryCronMonitorObject>;
export const SentryCronMonitorSchema: z.ZodType<SentryCronMonitor> = SentryCronMonitorObject;

export const SentryCronsListRequestSchema = request("sentry.crons.list.request", {
  ...connectionField,
  projects: z.array(z.number()).optional(),
  environments: z.array(z.string()).optional(),
  query: z.string().optional(),
});
export const SentryCronsListResponseSchema = response("sentry.crons.list.response", {
  monitors: z.array(SentryCronMonitorSchema),
});
/** A monitor's check-ins, newest first (`.../monitors/{slug}/checkins/`). */
export const SentryCronCheckinsRequestSchema = request("sentry.cron.checkins.request", {
  ...connectionField,
  ...cursorFields,
  projectSlug: z.string().min(1),
  monitorSlug: z.string().min(1),
  environments: z.array(z.string()).optional(),
  statsPeriod: z.string().optional(),
  start_ms: z.number().optional(),
  end_ms: z.number().optional(),
});
export const SentryCronCheckinsResponseSchema = response("sentry.cron.checkins.response", {
  checkins: z.array(SentryCheckInSchema),
  nextCursor: z.string().nullable(),
});

// ── dashboards ──────────────────────────────────────────────────────────

const SentryDashboardRowObject = z.object({
  id: z.string(),
  title: z.string(),
  dateCreated_ms: z.number().nullable(),
  createdBy: z.string().nullable(),
  widgetCount: z.number(),
  /** Sentry's prebuilt "General" dashboard. */
  prebuilt: z.boolean(),
  webUrl: z.string(),
});
export type SentryDashboardRow = z.infer<typeof SentryDashboardRowObject>;
export const SentryDashboardRowSchema: z.ZodType<SentryDashboardRow> = SentryDashboardRowObject;

export const SentryWidgetQuerySchema = z.object({
  name: z.string(),
  fields: z.array(z.string()),
  aggregates: z.array(z.string()),
  columns: z.array(z.string()),
  conditions: z.string(),
  orderby: z.string(),
});

const SentryWidgetObject = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string().nullable(),
  /** `line` | `area` | `bar` | `table` | `big_number` | `top_n` | … */
  displayType: z.string(),
  /** `error-events` | `transaction-like` | `spans` | `issue` | `release` | `logs` | `discover` | … */
  widgetType: z.string(),
  interval: z.string().nullable(),
  limit: z.number().nullable(),
  queries: z.array(SentryWidgetQuerySchema),
  layout: z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() }).nullable(),
  /** The daemon can run it (`dashboard.widget.query`); false → show "Open in Sentry". */
  supported: z.boolean(),
});
export type SentryWidget = z.infer<typeof SentryWidgetObject>;
export const SentryWidgetSchema: z.ZodType<SentryWidget> = SentryWidgetObject;

const SentryDashboardObject = SentryDashboardRowObject.extend({
  widgets: z.array(SentryWidgetSchema),
  /** Saved page filters of the dashboard, if any. */
  projects: z.array(z.number()),
  environments: z.array(z.string()),
  statsPeriod: z.string().nullable(),
});
export type SentryDashboard = z.infer<typeof SentryDashboardObject>;
export const SentryDashboardSchema: z.ZodType<SentryDashboard> = SentryDashboardObject;

export const SentryDashboardsListRequestSchema = request("sentry.dashboards.list.request", {
  ...connectionField,
  ...cursorFields,
  query: z.string().optional(),
});
export const SentryDashboardsListResponseSchema = response("sentry.dashboards.list.response", {
  dashboards: z.array(SentryDashboardRowSchema),
  nextCursor: z.string().nullable(),
});
export const SentryDashboardGetRequestSchema = request("sentry.dashboard.get.request", {
  ...connectionField,
  /** Numeric id, or `default-overview` for the prebuilt one. */
  id: z.string().min(1),
});
export const SentryDashboardGetResponseSchema = response("sentry.dashboard.get.response", {
  dashboard: SentryDashboardSchema.nullable(),
});

/**
 * One widget's data. `kind`: `time_series` (`series`, one per yAxis or top group), `table`
 * (`table`), `big_number` (`value` + `table` with one row), `unsupported`.
 */
const SentryWidgetResultObject = z.object({
  kind: z.string(),
  series: z.array(SentrySeriesSchema),
  table: SentryTableSchema.nullable(),
  value: z.number().nullable(),
  /** Column type/unit of `value`. */
  valueType: z.string().nullable(),
  valueUnit: z.string().nullable(),
  warnings: z.array(z.string()),
});
export type SentryWidgetResult = z.infer<typeof SentryWidgetResultObject>;
export const SentryWidgetResultSchema: z.ZodType<SentryWidgetResult> = SentryWidgetResultObject;

/** The daemon reads the dashboard and runs the widget's queries with the page filter. */
export const SentryDashboardWidgetQueryRequestSchema = request(
  "sentry.dashboard.widget.query.request",
  {
    ...connectionField,
    ...pageFilterFields,
    dashboardId: z.string().min(1),
    widgetId: z.string().min(1),
  },
);
export const SentryDashboardWidgetQueryResponseSchema = response(
  "sentry.dashboard.widget.query.response",
  { widgetId: z.string(), result: SentryWidgetResultSchema.nullable() },
);

// ── replays ─────────────────────────────────────────────────────────────

const SentryReplayObject = z.object({
  id: z.string(),
  user: z.string().nullable(),
  project: z.string().nullable(),
  startedAt_ms: z.number().nullable(),
  finishedAt_ms: z.number().nullable(),
  duration_ms: z.number().nullable(),
  countErrors: z.number(),
  countDeadClicks: z.number(),
  countRageClicks: z.number(),
  /** First URL of the session. */
  url: z.string().nullable(),
  urlCount: z.number(),
  browser: z.string().nullable(),
  os: z.string().nullable(),
  device: z.string().nullable(),
  webUrl: z.string(),
});
export type SentryReplay = z.infer<typeof SentryReplayObject>;
export const SentryReplaySchema: z.ZodType<SentryReplay> = SentryReplayObject;

export const SentryReplaysListRequestSchema = request("sentry.replays.list.request", {
  ...connectionField,
  ...pageFilterFields,
  ...cursorFields,
  query: z.string().optional(),
  /** `-started_at` (default) | `-duration` | `-count_errors` | `-count_rage_clicks` | … */
  sort: z.string().optional(),
});
export const SentryReplaysListResponseSchema = response("sentry.replays.list.response", {
  replays: z.array(SentryReplaySchema),
  nextCursor: z.string().nullable(),
});

// ── search suggestions ──────────────────────────────────────────────────

export const SentryTagKeySchema = z.object({
  key: z.string(),
  name: z.string(),
  totalValues: z.number().nullable(),
});
/** Tag keys for the search bar (`/tags/`). `dataset`: `events` (default) | `issuePlatform`. */
export const SentryTagsKeysRequestSchema = request("sentry.tags.keys.request", {
  ...connectionField,
  ...pageFilterFields,
  dataset: z.string().optional(),
});
export const SentryTagsKeysResponseSchema = response("sentry.tags.keys.response", {
  keys: z.array(SentryTagKeySchema),
});
export const SentryTagsValuesRequestSchema = request("sentry.tags.values.request", {
  ...connectionField,
  ...pageFilterFields,
  key: z.string().min(1),
  search: z.string().optional(),
  dataset: z.string().optional(),
});
export const SentryTagsValuesResponseSchema = response("sentry.tags.values.response", {
  values: z.array(z.object({ value: z.string(), count: z.number().nullable() })),
});

// ── triage (Can triage only) ────────────────────────────────────────────

/**
 * Bulk triage (`PUT /organizations/{org}/issues/?id=…`). Set only what changes. `status`:
 * `resolved` | `resolvedInNextRelease` | `unresolved` | `ignored` (Archive). `ignoreUntilEscalating`
 * / `ignoreDuration_min` / `ignoreCount` refine `ignored`. `assignedTo`: an actor (`user:1`,
 * `team:2`), a username/email, or "" to unassign. Needs `Can triage`, else `read_only`.
 */
export const SentryIssuesUpdateRequestSchema = request("sentry.issues.update.request", {
  ...connectionField,
  issueIds: z.array(z.string()).min(1),
  status: z.string().optional(),
  ignoreUntilEscalating: z.boolean().optional(),
  ignoreDuration_min: z.number().optional(),
  ignoreCount: z.number().optional(),
  assignedTo: z.string().optional(),
  isBookmarked: z.boolean().optional(),
  hasSeen: z.boolean().optional(),
});
export const SentryIssuesUpdateResponseSchema = response("sentry.issues.update.response", {
  /** The issues as Sentry returns them after the change. */
  issues: z.array(SentryIssueSchema),
});
export const SentryIssueCommentRequestSchema = request("sentry.issue.comment.request", {
  ...connectionField,
  issueId: z.string().min(1),
  text: z.string().min(1),
});
export const SentryIssueCommentResponseSchema = response("sentry.issue.comment.response", {
  activity: SentryActivitySchema.nullable(),
});

// ── pushes ──────────────────────────────────────────────────────────────

export const SentryConnectionsChangedSchema = z.object({
  type: z.literal("sentry.connections.changed"),
  payload: z.object(connectionsPayload),
});
/** End of a browser sign-in started with `auth.browser_start` (to every session). */
export const SentryAuthBrowserFinishedSchema = z.object({
  type: z.literal("sentry.auth.browser.finished"),
  payload: z.object({
    flowId: z.string(),
    connectionId: z.string(),
    ok: z.boolean(),
    /** Failure: `cancelled` ("Sign-in was cancelled"), `timeout`, `denied`, `sentry_error`, … */
    errorCode: z.string().nullable(),
    error: z.string().nullable(),
    connection: SentryConnectionSchema.nullable(),
  }),
});

export const SentryRequestSchemas = [
  SentryConnectionsListRequestSchema,
  SentryConnectionsSaveRequestSchema,
  SentryConnectionsDeleteRequestSchema,
  SentryConnectionsSetDefaultRequestSchema,
  SentryConnectionsCheckRequestSchema,
  SentryConnectionsOrganizationsRequestSchema,
  SentryOAuthAppGetRequestSchema,
  SentryOAuthAppSaveRequestSchema,
  SentryOAuthAppDeleteRequestSchema,
  SentryAuthBrowserStartRequestSchema,
  SentryAuthBrowserCancelRequestSchema,
  SentryAuthSignOutRequestSchema,
  SentryProjectsListRequestSchema,
  SentryEnvironmentsListRequestSchema,
  SentryAssigneesListRequestSchema,
  SentryIssuesListRequestSchema,
  SentryIssuesCountRequestSchema,
  SentryIssueGetRequestSchema,
  SentryIssueEventsRequestSchema,
  SentryIssueTagsRequestSchema,
  SentryIssueTagValuesRequestSchema,
  SentryEventGetRequestSchema,
  SentryExploreQueryRequestSchema,
  SentryExploreStatsRequestSchema,
  SentryTracesListRequestSchema,
  SentryTraceGetRequestSchema,
  SentrySpanGetRequestSchema,
  SentryReleasesListRequestSchema,
  SentryReleaseGetRequestSchema,
  SentryAlertsListRequestSchema,
  SentryAlertHistoryRequestSchema,
  SentryIncidentsListRequestSchema,
  SentryCronsListRequestSchema,
  SentryCronCheckinsRequestSchema,
  SentryDashboardsListRequestSchema,
  SentryDashboardGetRequestSchema,
  SentryDashboardWidgetQueryRequestSchema,
  SentryReplaysListRequestSchema,
  SentryTagsKeysRequestSchema,
  SentryTagsValuesRequestSchema,
  SentryIssuesUpdateRequestSchema,
  SentryIssueCommentRequestSchema,
] as const;

export const SentryResponseSchemas = [
  SentryConnectionsListResponseSchema,
  SentryConnectionsSaveResponseSchema,
  SentryConnectionsDeleteResponseSchema,
  SentryConnectionsSetDefaultResponseSchema,
  SentryConnectionsCheckResponseSchema,
  SentryConnectionsOrganizationsResponseSchema,
  SentryOAuthAppGetResponseSchema,
  SentryOAuthAppSaveResponseSchema,
  SentryOAuthAppDeleteResponseSchema,
  SentryAuthBrowserStartResponseSchema,
  SentryAuthBrowserCancelResponseSchema,
  SentryAuthSignOutResponseSchema,
  SentryProjectsListResponseSchema,
  SentryEnvironmentsListResponseSchema,
  SentryAssigneesListResponseSchema,
  SentryIssuesListResponseSchema,
  SentryIssuesCountResponseSchema,
  SentryIssueGetResponseSchema,
  SentryIssueEventsResponseSchema,
  SentryIssueTagsResponseSchema,
  SentryIssueTagValuesResponseSchema,
  SentryEventGetResponseSchema,
  SentryExploreQueryResponseSchema,
  SentryExploreStatsResponseSchema,
  SentryTracesListResponseSchema,
  SentryTraceGetResponseSchema,
  SentrySpanGetResponseSchema,
  SentryReleasesListResponseSchema,
  SentryReleaseGetResponseSchema,
  SentryAlertsListResponseSchema,
  SentryAlertHistoryResponseSchema,
  SentryIncidentsListResponseSchema,
  SentryCronsListResponseSchema,
  SentryCronCheckinsResponseSchema,
  SentryDashboardsListResponseSchema,
  SentryDashboardGetResponseSchema,
  SentryDashboardWidgetQueryResponseSchema,
  SentryReplaysListResponseSchema,
  SentryTagsKeysResponseSchema,
  SentryTagsValuesResponseSchema,
  SentryIssuesUpdateResponseSchema,
  SentryIssueCommentResponseSchema,
] as const;

export const SentryPushSchemas = [
  SentryConnectionsChangedSchema,
  SentryAuthBrowserFinishedSchema,
] as const;

export const SENTRY_REQUEST_TYPES = SentryRequestSchemas.map(
  (schema) => schema.shape.type.value,
) as readonly SentryRequest["type"][];

/** Requests that change Sentry or the stored connections (`daemon.manage`). */
export const SENTRY_MANAGE_REQUEST_TYPES = [
  "sentry.connections.save.request",
  "sentry.connections.delete.request",
  "sentry.connections.set_default.request",
  "sentry.oauth_app.save.request",
  "sentry.oauth_app.delete.request",
  "sentry.auth.browser_start.request",
  "sentry.auth.browser_cancel.request",
  "sentry.auth.sign_out.request",
  "sentry.issues.update.request",
  "sentry.issue.comment.request",
] as const satisfies readonly SentryRequest["type"][];

export type SentryRequest = z.infer<(typeof SentryRequestSchemas)[number]>;
export type SentryResponse = z.infer<(typeof SentryResponseSchemas)[number]>;
export type SentryPush = z.infer<(typeof SentryPushSchemas)[number]>;
