# Sentry

The `sentry` built-in (spec 44, ADR-0070) lets agents search a Sentry organization — issues,
events, traces, releases, alerts, crons, dashboards and replays — and gives the app a data layer
for the Sentry cockpit. It is off by default. Everything goes through one daemon-side client for
Sentry's Web API `/api/0/` in `plugins/sentry/server`; Sentry's MCP server is not used.

## Connections

A host keeps any number of connections (name, Sentry URL, organization, sign-in method). One is
the Default; agents and cockpit requests use it unless they name another. Records live in
`$JAGENTDESK_HOME/builtin-plugins/sentry/connections.json`; each connection's token set is one
encrypted entry `sentry.<id>` in the built-in secret store (`builtin-plugins/secrets.json`), and
each Sentry URL's API Application is one entry `sentry.app.<url>`. Tokens and client secrets travel
only inbound (save requests) and never appear on a response, a push, a tool result or a log line.

| Method               | How it works                                                                                                     |
| -------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Sign in with browser | OAuth 2 against an API Application the user created once. Desktop only: the system browser opens Sentry's page   |
| Auth token           | A user auth token pasted from Settings → Account → API → Auth Tokens. Works from any client, including the phone |

### Sign in with browser

Needs an API Application for the Sentry URL (Settings → Account → API → Applications). The app's
guided "Create a Sentry app" step opens `applicationsUrl` and shows `redirectUri`
(`http://127.0.0.1/sentry/callback`, no port); the user pastes the Client ID and, for a
confidential app, the Client Secret (`sentry.oauth_app.save`). It is stored once per URL and reused.

`sentry.auth.browser_start` picks the flow from what the Sentry instance supports:

- **Device grant** (RFC 8628; Sentry 26.x): `POST /oauth/device/code/` returns a user code and
  `verification_uri_complete`. The daemon polls `POST /oauth/token/`
  (`grant_type=urn:ietf:params:oauth:grant-type:device_code`) at Sentry's interval. The page the
  browser opens already carries the code; the user only clicks Approve. No loopback port.
- **Authorization code + PKCE** (S256), when `/oauth/device/code/` answers 404: the daemon listens
  once on `127.0.0.1:<ephemeral>` for `/sentry/callback`, checks `state`, exchanges the code, and
  answers with "Connected to JAgentDesk. You can close this tab." Sentry accepts any loopback port
  when the registered redirect URI has none (RFC 8252 §7.3, `ApiApplication.is_valid_redirect_uri`).

Both flows close after 5 minutes (`timeout`); `browser_cancel` ends one early (`cancelled`, shown as
"Sign-in was cancelled"). The result arrives as the `sentry.auth.browser.finished` push. The
desktop opens `openUrl` with `shell.openExternal`; tests set `JAGENTDESK_TEST_URL_OPENER` to an
executable that receives the URL instead (`packages/desktop/src/features/sentry-sign-in.ts`). The
phone has no loopback to the daemon and no way to open the browser on the host, so it uses the
connections the desktop made, or an auth token (ADR-0070 §2).

OAuth access tokens expire after 30 days (`ApiToken.DEFAULT_EXPIRATION`); the daemon refreshes with `grant_type=refresh_token`
a day before `expiresAt_ms`, and once on a 401. Refresh is single-flight per connection because
Sentry rotates the refresh token. A refresh Sentry rejects makes the connection "Sign in again".
Public clients refresh without a secret.

### Access level

On every check the daemon reads `GET /api/0/` (`auth.scopes`: scopes stored on the token, `user`)
and `GET /api/0/organizations/{org}/` (`access`: the effective scopes, the token's scopes intersected
with the member's role, and `orgRole`). `event:write` in `access` → **Can triage**; anything else →
**Read only**. OAuth sign-in asks for `org:read project:read team:read member:read event:read
event:write alerts:read`; the role still decides. A pasted token needs `org:read project:read
team:read member:read event:read` (add `event:write` to triage).

Status values: `connected`, `needs_organization`, `sign_in_again` (OAuth), `unauthorized` (token
rejected), `unreachable`, `checking`. The app shows them as "Connected", "Choose an organization",
"Sign in again", "Unauthorized", "Can't reach".

## Agent tools

Read tools: `sentry_list_projects`, `sentry_search_issues`, `sentry_get_issue`,
`sentry_list_issue_events`, `sentry_get_event`, `sentry_issue_tag_values`, `sentry_search_events`,
`sentry_get_trace`, `sentry_list_releases`, `sentry_get_release`, `sentry_list_alerts`,
`sentry_list_crons`, `sentry_list_replays`.

Write tools: `sentry_update_issue` (resolve, resolve in next release, ignore/archive, unresolve,
assign, bookmark) and `sentry_add_issue_comment`. They are in an agent's catalog only when some
connection is Can triage at launch, check the target connection again, and always raise the
permission card. No tool deletes anything.

Results are compact JSON: at most 100 issues or 200 events per call, stack traces cut to 30 frames
(in-app frames kept first, each with its code context), `truncated` and a `hint`. Unless the
connection has `showPiiToAgents`, results replace `user.email`, `user.ip_address`, `user.username`,
IP addresses and emails inside tags, breadcrumbs and messages, request bodies, cookies and auth
headers with `[masked]` (ADR-0070 §4). The cockpit is not masked: it shows what Sentry shows.

## RPC contract (for the cockpit)

Gate the surface on `server_info.features.sentry`; the flag follows the plugin switch. Call
`client.sentry(type, params)`; it resolves with the response payload. Every payload has
`requestId`, `error` and `errorCode`; on failure the data fields are empty. A turned-off plugin
rejects with `plugin_disabled`. Every data request takes an optional `connectionId` (null →
Default). Times are epoch ms (`_ms`); durations are ms. Each entity carries `webUrl`, the Sentry
page for "Open in Sentry". Schemas: `packages/protocol/src/sentry/rpc-schemas.ts`.

Error codes: `no_connection`, `no_organization`, `not_found`, `invalid_input`, `sign_in_again`,
`unauthorized`, `forbidden`, `read_only`, `unreachable`, `unsupported`, `rate_limited`,
`sentry_error`, `cancelled`, `timeout`.

**Page filter** (`F` below): `projects?: number[]` (ids; empty = all), `environments?: string[]`,
`statsPeriod?` (`1h`, `24h`, `7d`, `14d`, `30d`, `90d`) or `start_ms?`/`end_ms?`. **Paging** (`P`):
`cursor?`, `limit?`; responses return `nextCursor`.

| Request (`sentry.….request`) | Params                                                                                                                                                     | Response                                                                                                                                                                                        |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `connections.list`           | —                                                                                                                                                          | `connections[]`, `defaultId`                                                                                                                                                                    |
| `connections.save`           | `connection {id ("" = new), name, url, authMethod (browser/token), token?, organization?, showPiiToAgents?}`                                               | `connection`                                                                                                                                                                                    |
| `connections.delete`         | `id`                                                                                                                                                       | —                                                                                                                                                                                               |
| `connections.set_default`    | `id`                                                                                                                                                       | —                                                                                                                                                                                               |
| `connections.check`          | `id`                                                                                                                                                       | `connection` (scopes, identity, orgRole, access, status)                                                                                                                                        |
| `connections.organizations`  | `id`                                                                                                                                                       | `organizations[] {id, slug, name}` — the "Organization" picker; save with `organization: slug`                                                                                                  |
| `oauth_app.get`              | `url`                                                                                                                                                      | `app {configured, clientId, hasClientSecret, redirectUri, applicationsUrl}`                                                                                                                     |
| `oauth_app.save`             | `url, clientId, clientSecret?` ("" = public client)                                                                                                        | `app`                                                                                                                                                                                           |
| `oauth_app.delete`           | `url`                                                                                                                                                      | —                                                                                                                                                                                               |
| `auth.browser_start`         | `id` (a `browser` connection)                                                                                                                              | `flowId, mode (device/loopback), openUrl, userCode, expiresAt_ms`; then the `auth.browser.finished` push                                                                                        |
| `auth.browser_cancel`        | `flowId`                                                                                                                                                   | —                                                                                                                                                                                               |
| `auth.sign_out`              | `id`                                                                                                                                                       | `connection`                                                                                                                                                                                    |
| `projects.list`              | —                                                                                                                                                          | `projects[] {id, slug, name, platform, isMember, hasAccess, teams, environments, firstEvent_ms}`                                                                                                |
| `environments.list`          | `projects?`                                                                                                                                                | `environments[]`                                                                                                                                                                                |
| `assignees.list`             | —                                                                                                                                                          | `users[]`, `teams[]` `{type, id, name, actor, email, avatarUrl}`                                                                                                                                |
| `issues.list`                | F, P, `query?, sort? (date/new/freq/user/trends/inbox), groupStatsPeriod? (24h/14d/"")`                                                                    | `issues[]` (below), `nextCursor`, `total`                                                                                                                                                       |
| `issues.count`               | F, `queries[]`                                                                                                                                             | `counts {query: n}` — the tab counts                                                                                                                                                            |
| `issue.get`                  | `issueId` (id or short id)                                                                                                                                 | `issue` + `firstRelease, lastRelease, stats24h, stats30d, activity[], seenBy, participants, statusDetails`                                                                                      |
| `issue.events`               | P, `issueId, query?, environments?, statsPeriod?/start_ms?/end_ms?`                                                                                        | `events[] {eventId, title, message, dateCreated_ms, user, release, environment, tags}`, `nextCursor`                                                                                            |
| `issue.tags`                 | `issueId, environments?, limit?`                                                                                                                           | `tags[] {key, name, totalValues, topValues[] {value, name, count, firstSeen_ms, lastSeen_ms}}`                                                                                                  |
| `issue.tag_values`           | P, `issueId, key, environments?, sort?`                                                                                                                    | `values[]`, `nextCursor`                                                                                                                                                                        |
| `event.get`                  | `issueId + eventId? (latest/oldest/recommended/id)`, or `projectSlug + eventId`                                                                            | `event` (below) with `previousEventId`, `nextEventId`                                                                                                                                           |
| `explore.query`              | F, P, `dataset? (spans/errors/transactions/discover/logs), fields[], query?, sort?`                                                                        | `table {columns[] {name, type, unit}, rows[]}`, `nextCursor`                                                                                                                                    |
| `explore.stats`              | F, `dataset?, yAxis[], query?, interval?, groupBy?, topEvents?, sort?`                                                                                     | `series[] {label, yAxis, points[] {t_ms, v}}`, `interval_ms`                                                                                                                                    |
| `traces.list`                | F, P, `query?, sort?`                                                                                                                                      | `traces[] {traceId, name, project, start_ms, end_ms, duration_ms, numSpans, numErrors, breakdowns[]}`                                                                                           |
| `trace.get`                  | `traceId, timestamp_ms?, statsPeriod?, maxSpans?` (default 2000, max 10000)                                                                                | `trace {spans[] depth-first {spanId, parentSpanId, depth, op, description, start_ms, duration_ms, errors[]}, orphanErrors[], truncated}`                                                        |
| `span.get`                   | `traceId, spanId, projectSlug?, statsPeriod?`                                                                                                              | `attributes {}` — the span panel                                                                                                                                                                |
| `releases.list`              | F, P, `query?, sort?, status?`                                                                                                                             | `releases[] {version, shortVersion, dateCreated_ms, newGroups, commitCount, authors, lastDeploy, projects[] {sessionsAdoption, adoption (users), crashFreeSessions, crashFreeUsers, sessions}}` |
| `release.get`                | `version, project?, statsPeriod?`                                                                                                                          | `release`, `commits[]`, `deploys[]`, `newIssues[]`                                                                                                                                              |
| `alerts.list`                | `projects?, query?`                                                                                                                                        | `alerts[]` (workflows / issue rules), `monitors[]` (detectors / metric rules) `{id, kind, type, name, enabled, state, lastTriggered_ms, summary, openIssue}`                                    |
| `alert.history`              | F, P, `alertId, kind`                                                                                                                                      | `entries[] {issueId, shortId, title, count, lastTriggered_ms, eventId}`                                                                                                                         |
| `incidents.list`             | F, P, `monitorId?`                                                                                                                                         | `incidents[] {id, title, status, start_ms, end_ms, alertId, issueId}`                                                                                                                           |
| `crons.list`                 | `projects?, environments?, query?`                                                                                                                         | `monitors[] {slug, name, status, isMuted, project, scheduleType, schedule, timezone, environments[] {status, lastCheckIn_ms, nextCheckIn_ms}}`                                                  |
| `cron.checkins`              | P, `projectSlug, monitorSlug, environments?, statsPeriod?/start_ms?/end_ms?`                                                                               | `checkins[] {id, status (ok/error/missed/timeout/in_progress), environment, dateCreated_ms, expectedTime_ms, duration_ms}`                                                                      |
| `dashboards.list`            | P, `query?`                                                                                                                                                | `dashboards[] {id, title, widgetCount, prebuilt}`                                                                                                                                               |
| `dashboard.get`              | `id`                                                                                                                                                       | `dashboard {widgets[] {id, title, displayType, widgetType, queries[], layout, supported}, projects, environments, statsPeriod}`                                                                 |
| `dashboard.widget.query`     | F, `dashboardId, widgetId`                                                                                                                                 | `widgetId`, `result {kind (time_series/table/big_number/unsupported), series[], table, value, valueType, valueUnit}`                                                                            |
| `replays.list`               | F, P, `query?, sort?`                                                                                                                                      | `replays[] {id, user, project, startedAt_ms, duration_ms, countErrors, countRageClicks, url, browser, os}`                                                                                      |
| `tags.keys`                  | F, `dataset?`                                                                                                                                              | `keys[] {key, name, totalValues}` — search-bar suggestions                                                                                                                                      |
| `tags.values`                | F, `key, search?, dataset?`                                                                                                                                | `values[] {value, count}`                                                                                                                                                                       |
| `issues.update`              | `issueIds[], status?, ignoreUntilEscalating?, ignoreDuration_min?, ignoreCount?, assignedTo?, isBookmarked?, hasSeen?` — Can triage only, else `read_only` | `issues[]`                                                                                                                                                                                      |
| `issue.comment`              | `issueId, text` — Can triage only                                                                                                                          | `activity`                                                                                                                                                                                      |

Pushes: `sentry.connections.changed {connections, defaultId}` to every session while the plugin is
on; `sentry.auth.browser.finished {flowId, connectionId, ok, errorCode, error, connection}`.

Issue row (`SentryIssue`): `id, shortId, title, culprit, level, status, substatus, priority,
isUnhandled, isBookmarked, hasSeen, type, issueCategory, metadataType, metadataValue, filename,
function, project {id, slug, name, platform}, count, userCount, firstSeen_ms, lastSeen_ms,
assignedTo, numComments, stats[] {t_ms, v}, webUrl`. Issue-stream tabs are queries:
Unresolved `is:unresolved`, For Review `is:unresolved is:for_review`, Regressed `is:regressed`,
Escalating `is:escalating`, Archived `is:archived`.

Event (`SentryEventDetail`): `exceptions[] {type, value, module, mechanism, handled, frames[]
{filename, absPath, module, function, lineNo, colNo, inApp, context [[line, text]], vars,
package}, framesOmitted}` (Sentry's order: oldest call first, crashing frame last; outermost
exception last), `breadcrumbs[] {type, category, level, message, timestamp_ms, data}`,
`contexts {browser: {name, version}, os: {...}, ...}`, `tags[] {key, value}`, `user`, `request
{url, method, query, headers, data}`, `sdk`, `traceId`, `spanId`, `release`, `environment`.

Cockpit mapping: Issues → `issues.list` + `issues.count` + `tags.keys/values` (search bar) +
`assignees.list`; Issue details → `issue.get`, `event.get` (walk with previous/next),
`issue.events`, `issue.tags`, `issue.tag_values`, `explore.stats` with `dataset: errors,
query: "issue:<shortId>"` for the event chart; Traces → `traces.list`, `explore.query` /
`explore.stats` (`dataset: spans`), `trace.get`, `span.get`; Releases → `releases.list` +
`release.get`; Alerts → `alerts.list`, `alert.history`, `incidents.list`; Crons → `crons.list` +
`cron.checkins`; Dashboards → `dashboards.list`, `dashboard.get`, one `dashboard.widget.query` per
supported widget; Replays → `replays.list`. Hide every write action unless the connection's
`canTriage` is true.

## Sentry API used

Verified against the source of Sentry 26.11.0 (`src/sentry/api/urls.py`,
`src/sentry/workflow_engine/endpoints/urls.py`, `src/sentry/web/frontend/oauth_*.py`) and run against
a self-hosted 26.11.0. Organization routes are `/api/0/organizations/{org}/…`.

| Purpose                     | Endpoint                                                                                                     |
| --------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Token scopes, user          | `GET /api/0/`                                                                                                |
| Organizations, access, role | `GET /api/0/organizations/`, `GET …/{org}/` (`access`, `orgRole`)                                            |
| OAuth                       | `POST /oauth/device/code/`, `GET /oauth/authorize/`, `POST /oauth/token/` (code, refresh, device_code)       |
| Projects, environments      | `GET …/projects/`, `GET …/environments/`                                                                     |
| Members, teams              | `GET …/members/`, `GET …/teams/`                                                                             |
| Issues                      | `GET/PUT …/issues/`, `GET …/issues-count/`, `GET/PUT …/issues/{id}/`, `GET …/shortids/{shortId}/`            |
| Issue events, tags          | `GET …/issues/{id}/events/`, `…/events/{latest,oldest,recommended,id}/`, `…/tags/`, `…/tags/{key}/values/`   |
| Comments, activity          | `POST …/issues/{id}/comments/`, `GET …/issues/{id}/activities/`                                              |
| Event by id                 | `GET /api/0/projects/{org}/{project}/events/{id}/`                                                           |
| Explore / Discover          | `GET …/events/?dataset=`, `GET …/events-stats/`, `GET …/traces/`, `GET …/trace/{id}/`                        |
| Tags                        | `GET …/tags/`, `GET …/tags/{key}/values/`                                                                    |
| Releases                    | `GET …/releases/?health=1`, `GET …/releases/{version}/`, `…/commits/`, `…/deploys/`                          |
| Alerts (26.x)               | `GET …/workflows/`, `GET …/detectors/`, `GET …/workflows/{id}/group-history/`, `GET …/open-periods/`         |
| Alerts (older)              | `GET …/combined-rules/`, `GET …/incidents/`, `GET /api/0/projects/{org}/{project}/rules/{id}/group-history/` |
| Crons                       | `GET …/monitors/`, `GET /api/0/projects/{org}/{project}/monitors/{slug}/checkins/`                           |
| Dashboards                  | `GET …/dashboards/`, `GET …/dashboards/{id}/`; widgets run through `events/` and `events-stats/`             |
| Replays                     | `GET …/replays/`                                                                                             |

Gotchas:

- Sentry 26.x replaced alert rules and metric alerts with the workflow engine: "Alerts" are
  `workflows`, "Monitors" are `detectors`. `combined-rules`, `alert-rules` and `incidents` are gone;
  the daemon falls back to them only when `workflows/` answers 404.
- Pagination is the `Link` header (`rel="next"; results="true"; cursor="…"`), not the body.
- `events/{id}` inside an issue returns `previousEventID`/`nextEventID`; outside an issue it needs
  the project slug.
- `events-stats` rounds the window end down to the interval unless `partial=1` is sent, which
  hides the newest bucket (an hour of data with `interval=1h`). The daemon always sends it.
- `open-periods/` (monitor incidents) takes exactly one `detectorId` or `groupId`; the daemon asks
  each metric, uptime and cron monitor.
- An issue event has `projectID` but no slug; the daemon reads the slug from the issue.
- `/api/0/` answers anonymous requests with `auth: null`, but a bad or expired Bearer token gets 401.
- Self-hosted runs in single-organization mode: rename the default `sentry` organization instead of
  creating one.
- Release health needs `health=1` and at most one project; adoption and crash-free come from
  sessions, so an SDK without session tracking shows none.

## Trying it locally

Install `getsentry/self-hosted` at a pinned tag into a temp dir with a `.env.custom` that sets
`COMPOSE_PROJECT_NAME`, `SENTRY_BIND=127.0.0.1:<port>` and `COMPOSE_PROFILES=feature-complete`
(traces, crons and replays need it); the installer needs bash ≥ 4.4. Set `system.url-prefix` in
`sentry/config.yml` to the bound URL so links and OAuth pages use it. Create users with
`docker compose run --rm web createuser`, then an organization, projects, tokens and an API
Application through the API. Send data with the real SDKs (`@sentry/node`, `sentry-sdk`) using the
projects' DSNs. `./scripts/reset.sh` removes everything. Use a local instance, never a company one,
for tests.
