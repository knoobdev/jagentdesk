import type {
  SentryActivity,
  SentryActor,
  SentryBreadcrumb,
  SentryEventDetail,
  SentryEventRow,
  SentryException,
  SentryFrame,
  SentryIssue,
  SentryIssueDetail,
  SentryIssueTag,
  SentryPoint,
  SentryProjectRef,
} from "@jagentdesk/protocol/sentry/rpc-schemas";

// Field-by-field mapping of Sentry `/api/0/` JSON to the wire DTOs. Inputs are untyped JSON; every
// reader tolerates missing fields so an older or newer Sentry degrades to nulls, not errors.

export type Json = Record<string, unknown>;

export function obj(value: unknown): Json {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {};
}

export function arr(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export function str(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return null;
}

export function text(value: unknown, fallback = ""): string {
  return str(value) ?? fallback;
}

export function num(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/** ISO date, epoch seconds (float) or epoch ms → epoch ms. */
export function ms(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value < 1e11 ? Math.round(value * 1000) : Math.round(value);
  }
  if (typeof value === "string" && value) {
    if (/^\d+(\.\d+)?$/u.test(value)) return ms(Number(value));
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? null : parsed;
  }
  return null;
}

/** Any JSON value as display text (objects as compact JSON, cut at `max`). */
export function display(value: unknown, max = 2000): string {
  if (value === null || value === undefined) return "";
  const raw = typeof value === "string" ? value : JSON.stringify(value);
  return raw.length > max ? `${raw.slice(0, max)}…` : raw;
}

export function stringMap(value: unknown, max = 2000): Record<string, string> {
  const out: Record<string, string> = {};
  if (Array.isArray(value)) {
    // `[[key, value], …]` (request headers/query) or `[{key, value}]` (tags).
    for (const entry of value) {
      if (Array.isArray(entry) && entry.length >= 2) out[String(entry[0])] = display(entry[1], max);
      else if (entry && typeof entry === "object") {
        const record = entry as Json;
        if (record.key !== undefined) out[String(record.key)] = display(record.value, max);
      }
    }
    return out;
  }
  for (const [key, entry] of Object.entries(obj(value))) {
    if (entry === null || entry === undefined) continue;
    out[key] = display(entry, max);
  }
  return out;
}

export function projectRef(value: unknown): SentryProjectRef {
  const project = obj(value);
  return {
    id: text(project.id),
    slug: text(project.slug),
    name: text(project.name, text(project.slug)),
    platform: str(project.platform),
  };
}

export function actor(value: unknown): SentryActor | null {
  const record = obj(value);
  const id = str(record.id);
  if (!id) return null;
  const type = text(record.type, "user");
  const user = obj(record.user);
  return {
    type,
    id,
    name: text(record.name, text(user.name, text(record.email, id))),
    actor: `${type}:${id}`,
    email: str(record.email) ?? str(user.email),
    avatarUrl: str(obj(record.avatar).avatarUrl) ?? str(user.avatarUrl),
  };
}

/** Sentry `stats` buckets `[[epoch_s, count], …]`. */
export function points(value: unknown): SentryPoint[] {
  return arr(value)
    .filter((entry): entry is unknown[] => Array.isArray(entry) && entry.length >= 2)
    .map((entry) => ({ t_ms: ms(entry[0]) ?? 0, v: num(entry[1]) }));
}

export function issueWebUrl(baseUrl: string, org: string, id: string): string {
  return `${baseUrl}/organizations/${encodeURIComponent(org)}/issues/${encodeURIComponent(id)}/`;
}

export function mapIssue(raw: unknown, baseUrl: string, org: string): SentryIssue {
  const issue = obj(raw);
  const metadata = obj(issue.metadata);
  const stats = obj(issue.stats);
  const firstStats = Object.values(stats)[0];
  const id = text(issue.id);
  return {
    id,
    shortId: text(issue.shortId, id),
    title: text(issue.title, "(no title)"),
    culprit: text(issue.culprit),
    level: text(issue.level, "error"),
    status: text(issue.status, "unresolved"),
    substatus: str(issue.substatus),
    priority: str(issue.priority),
    isUnhandled: issue.isUnhandled === true,
    isBookmarked: issue.isBookmarked === true,
    hasSeen: issue.hasSeen === true,
    type: text(issue.type, "default"),
    issueCategory: str(issue.issueCategory),
    metadataType: str(metadata.type),
    metadataValue: str(metadata.value) ?? str(metadata.title),
    filename: str(metadata.filename),
    function: str(metadata.function),
    project: projectRef(issue.project),
    count: num(issue.count) ?? 0,
    userCount: num(issue.userCount) ?? 0,
    firstSeen_ms: ms(issue.firstSeen),
    lastSeen_ms: ms(issue.lastSeen),
    assignedTo: actor(issue.assignedTo),
    numComments: num(issue.numComments) ?? 0,
    stats: points(firstStats),
    webUrl: str(issue.permalink) ?? issueWebUrl(baseUrl, org, id),
  };
}

export function mapActivity(raw: unknown): SentryActivity {
  const activity = obj(raw);
  const data = obj(activity.data);
  const type = text(activity.type);
  const user = obj(activity.user);
  return {
    id: text(activity.id),
    type,
    user: str(user.name) ?? str(user.email) ?? null,
    date_ms: ms(activity.dateCreated) ?? 0,
    text: type === "note" ? text(data.text) : activitySummary(type, data),
  };
}

function activitySummary(type: string, data: Json): string {
  switch (type) {
    case "set_resolved":
      return "Resolved";
    case "set_resolved_in_release":
      return `Resolved in ${text(data.version, "the next release")}`;
    case "set_resolved_by_age":
      return "Resolved by age";
    case "set_unresolved":
      return "Unresolved";
    case "set_ignored":
      return "Archived";
    case "set_regression":
      return `Regressed${data.version ? ` in ${text(data.version)}` : ""}`;
    case "assigned":
      return `Assigned to ${text(data.assigneeEmail, text(data.assignee))}`;
    case "unassigned":
      return "Unassigned";
    case "first_seen":
      return "First seen";
    case "set_escalating":
      return "Escalating";
    default:
      return type.replace(/_/gu, " ");
  }
}

export function mapIssueDetail(raw: unknown, baseUrl: string, org: string): SentryIssueDetail {
  const issue = obj(raw);
  const stats = obj(issue.stats);
  const names = (list: unknown) =>
    arr(list)
      .map((entry) => str(obj(entry).name) ?? str(obj(entry).email))
      .filter((name): name is string => Boolean(name));
  return {
    ...mapIssue(raw, baseUrl, org),
    firstRelease: str(obj(issue.firstRelease).version),
    lastRelease: str(obj(issue.lastRelease).version),
    userReportCount: num(issue.userReportCount) ?? 0,
    seenBy: names(issue.seenBy),
    participants: names(issue.participants),
    stats24h: points(stats["24h"]),
    stats30d: points(stats["30d"]),
    activity: arr(issue.activity).map(mapActivity),
    statusDetails: stringMap(issue.statusDetails),
  };
}

export function mapIssueTag(raw: unknown): SentryIssueTag {
  const tag = obj(raw);
  return {
    key: text(tag.key),
    name: text(tag.name, text(tag.key)),
    totalValues: num(tag.totalValues) ?? 0,
    topValues: arr(tag.topValues).map(mapTagValue),
  };
}

export function mapTagValue(raw: unknown) {
  const value = obj(raw);
  return {
    value: text(value.value),
    name: text(value.name, text(value.value)),
    count: num(value.count) ?? 0,
    firstSeen_ms: ms(value.firstSeen),
    lastSeen_ms: ms(value.lastSeen),
  };
}

function userDisplay(value: unknown): string | null {
  const user = obj(value);
  return (
    str(user.display) ??
    str(user.email) ??
    str(user.username) ??
    str(user.id) ??
    str(user.ip_address) ??
    str(user.name)
  );
}

export function tagValue(tags: unknown, key: string): string | null {
  for (const entry of arr(tags)) {
    const tag = obj(entry);
    if (tag.key === key) return str(tag.value);
  }
  return null;
}

export function mapEventRow(raw: unknown): SentryEventRow {
  const event = obj(raw);
  return {
    eventId: text(event.eventID, text(event.id)),
    title: text(event.title),
    message: text(event.message),
    dateCreated_ms: ms(event.dateCreated),
    platform: str(event.platform),
    user: userDisplay(event.user),
    release: tagValue(event.tags, "release"),
    environment: tagValue(event.tags, "environment"),
    tags: stringMap(event.tags, 200),
  };
}

function mapFrame(raw: unknown): SentryFrame {
  const frame = obj(raw);
  return {
    filename: str(frame.filename),
    absPath: str(frame.absPath),
    module: str(frame.module),
    function: str(frame.function),
    lineNo: num(frame.lineNo),
    colNo: num(frame.colNo),
    inApp: frame.inApp === true,
    context: arr(frame.context)
      .filter((line): line is unknown[] => Array.isArray(line) && line.length >= 2)
      .map((line) => [num(line[0]) ?? 0, text(line[1])] as [number, string]),
    vars: stringMap(frame.vars, 500),
    package: str(frame.package),
    platform: str(frame.platform),
  };
}

function mapException(raw: unknown): SentryException {
  const value = obj(raw);
  const mechanism = obj(value.mechanism);
  const stacktrace = obj(value.stacktrace ?? value.rawStacktrace);
  return {
    type: str(value.type),
    value: str(value.value),
    module: str(value.module),
    mechanism: str(mechanism.type),
    handled: typeof mechanism.handled === "boolean" ? mechanism.handled : null,
    threadId: str(value.threadId),
    frames: arr(stacktrace.frames).map(mapFrame),
    framesOmitted: 0,
  };
}

function mapBreadcrumb(raw: unknown): SentryBreadcrumb {
  const crumb = obj(raw);
  return {
    type: text(crumb.type, "default"),
    category: str(crumb.category),
    level: text(crumb.level, "info"),
    message: str(crumb.message),
    timestamp_ms: ms(crumb.timestamp),
    data: stringMap(crumb.data, 1000),
  };
}

export function eventWebUrl(
  baseUrl: string,
  org: string,
  issueId: string | null,
  projectSlug: string,
  eventId: string,
): string {
  if (issueId) return `${issueWebUrl(baseUrl, org, issueId)}events/${eventId}/`;
  return `${baseUrl}/organizations/${encodeURIComponent(org)}/discover/${encodeURIComponent(projectSlug)}:${eventId}/`;
}

export function mapEventDetail(
  raw: unknown,
  baseUrl: string,
  org: string,
  projectSlugHint: string | null,
): SentryEventDetail {
  const event = obj(raw);
  const entries = arr(event.entries).map(obj);
  const entry = (type: string) => obj(entries.find((candidate) => candidate.type === type)?.data);
  const exceptions = arr(entry("exception").values).map(mapException);
  const breadcrumbs = arr(entry("breadcrumbs").values).map(mapBreadcrumb);
  const message = entry("message");
  const requestEntry = entries.find((candidate) => candidate.type === "request");
  const request = requestEntry ? obj(requestEntry.data) : null;
  const contexts: Record<string, Record<string, string>> = {};
  for (const [name, context] of Object.entries(obj(event.contexts))) {
    contexts[name] = stringMap(context, 500);
  }
  const trace = obj(obj(event.contexts).trace);
  const issueId = str(event.groupID);
  const eventId = text(event.eventID, text(event.id));
  const projectSlug = text(event.projectSlug, projectSlugHint ?? "");
  const release = event.release;
  const sdk = obj(event.sdk);
  const tags = arr(event.tags).map((tag) => ({
    key: text(obj(tag).key),
    value: text(obj(tag).value),
  }));
  return {
    eventId,
    issueId,
    projectSlug,
    title: text(event.title),
    message: text(event.message),
    culprit: str(event.culprit),
    type: text(event.type, "default"),
    level: tagValue(event.tags, "level") ?? str(event.level),
    platform: str(event.platform),
    dateCreated_ms: ms(event.dateCreated),
    dateReceived_ms: ms(event.dateReceived),
    release:
      typeof release === "string"
        ? release
        : (str(obj(release).version) ?? tagValue(event.tags, "release")),
    environment: tagValue(event.tags, "environment"),
    dist: str(event.dist),
    tags,
    user: event.user ? stringMap(event.user, 500) : null,
    contexts,
    exceptions,
    logentry: str(message.formatted) ?? str(message.message),
    breadcrumbs,
    request: request
      ? {
          url: str(request.url),
          method: str(request.method),
          query: Array.isArray(request.query)
            ? new URLSearchParams(
                (request.query as unknown[])
                  .filter((pair): pair is unknown[] => Array.isArray(pair))
                  .map((pair) => [text(pair[0]), text(pair[1])]),
              ).toString()
            : str(request.query),
          headers: stringMap(request.headers, 500),
          data:
            request.data === null || request.data === undefined
              ? null
              : display(request.data, 8192),
        }
      : null,
    sdk: event.sdk ? { name: str(sdk.name), version: str(sdk.version) } : null,
    traceId: str(trace.trace_id),
    spanId: str(trace.span_id),
    previousEventId: str(event.previousEventID),
    nextEventId: str(event.nextEventID),
    webUrl: eventWebUrl(baseUrl, org, issueId, projectSlug, eventId),
  };
}
