# SigNoz

The `signoz` built-in (spec 43, ADR-0069) lets agents query a SigNoz instance — traces, logs,
metrics, dashboards, alerts and exceptions — and gives the app a data layer for the SigNoz
cockpit. It is off by default. Everything goes through one daemon-side SigNoz client in
`plugins/signoz/server`; the SigNoz MCP server is not used.

## Connections

A host keeps any number of connections (name, base URL, sign-in method). One is the Default;
agents and cockpit requests use it unless they name another. Records live in
`$JAGENTDESK_HOME/builtin-plugins/signoz/connections.json`; the token pair or API key of each
connection is one encrypted entry `signoz.<id>` in the built-in secret store
(`builtin-plugins/secrets.json`). Tokens and keys travel only inbound — the browser sign-in result
and the API key on save — and never appear on a response, a push, a tool result or a log line.

| Method               | How it works                                                                                                     |
| -------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Sign in with browser | Desktop only. A 1000 × 760 window on a fresh in-memory partition opens `<url>/login`; password and SSO both work |
| API key              | A service-account key in the `SIGNOZ-API-KEY` header. Works from any client, including the phone                 |

Browser sign-in (`packages/desktop/src/features/signoz-sign-in.ts`): the SigNoz web app stores its
session in `localStorage` (`AUTH_TOKEN`, `REFRESH_AUTH_TOKEN`). The window polls for both on the
SigNoz origin, returns them to the renderer, closes, and clears the partition. The renderer sends
them to the daemon with `signoz.auth.browser_complete.request`; the daemon stores them only after
`/api/v2/users/me` accepts them. The phone cannot read another app's storage, so it uses the
connections the desktop made, or an API key (ADR-0069 §2). SigNoz Cloud uses the same flow with
its tenant URL.

Session refresh (`plugins/signoz/server/api.ts`): SigNoz v0.15x issues opaque tokens. After the
rotation interval (30 min by default, `expiresIn` on every token response) the access token
answers 401 until `POST /api/v2/sessions/rotate` (Bearer access token + `{refreshToken}`) returns a
new pair. The daemon rotates when the stored `expiresIn` has passed, or once on a 401, single-flight
per connection because every rotation invalidates the previous pair. A pair unused for the idle
lifetime (7 days by default) or revoked cannot rotate: the connection shows "Sign in again". The
daemon checks every connection at start, so a restart after a long break rotates or reports at once.

Role: `GET /api/v2/users/me` → `userRoles[].role.name` for sessions,
`GET /api/v1/service_accounts/me` → `serviceAccountRoles[].role.name` for keys. `signoz-admin` →
Admin, `signoz-editor` → Editor; Viewer, anonymous and custom roles count as Viewer (read-only).

Status values: `connected`, `sign_in_again`, `unauthorized` (key rejected), `unreachable`,
`checking`. The app shows them as "Connected", "Sign in again", "Unauthorized", "Can't reach".

## Agent tools

Read tools, every role: `signoz_list_services`, `signoz_service_operations`,
`signoz_search_traces`, `signoz_get_trace`, `signoz_aggregate_traces`, `signoz_search_logs`,
`signoz_aggregate_logs`, `signoz_list_metrics`, `signoz_query_metrics`, `signoz_list_dashboards`,
`signoz_get_dashboard`, `signoz_list_alerts`, `signoz_alert_history`, `signoz_list_exceptions`,
`signoz_field_keys`, `signoz_field_values`.

Write tools: `signoz_create_dashboard`, `signoz_update_dashboard`, `signoz_create_alert`,
`signoz_update_alert`, `signoz_set_alert_disabled`. They are in an agent's catalog only when some
connection is Editor/Admin at launch, check the target connection's role again, and always raise
the permission card. A Viewer-only host shows no write tool at all.

Results are compact JSON with at most 200 rows or 100 spans, `truncated` and a `hint`.
`signoz_get_trace` keeps error spans and their ancestors first when it cuts a trace. Every tool
takes `connection` (name or id) and a window (`since`, or `start_ms`/`end_ms`). While connections
exist, the launch hint names them and tells agents to prefer `signoz_*` over another SigNoz MCP
server; the hint includes roles, so a role change reloads the agent's tools on its next turn.

## RPC contract (for the cockpit)

Gate the surface on `server_info.features.signoz`; the flag follows the plugin switch. Call
`client.signoz(type, params)`; it resolves with the response payload. Every payload has
`requestId`, `error` and `errorCode`; on failure the data fields are empty. A turned-off plugin
rejects with `plugin_disabled`. Every data request takes an optional `connectionId` (null → Default).
Times are epoch ms; durations are ms. Each entity carries `webUrl`, the SigNoz page for "Open in
SigNoz". Schemas: `packages/protocol/src/signoz/rpc-schemas.ts`.

Error codes: `no_connection`, `not_found`, `invalid_input`, `sign_in_again`, `unauthorized`,
`forbidden`, `read_only`, `unreachable`, `unsupported`, `signoz_error`.

| Request (`signoz.….request`) | Params                                                                                                         | Response                                                                                                                           |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `connections.list`           | —                                                                                                              | `connections[]`, `defaultId`                                                                                                       |
| `connections.save`           | `connection {id ("" = new), name, url, authMethod, apiKey?}`                                                   | `connection`                                                                                                                       |
| `connections.delete`         | `id`                                                                                                           | —                                                                                                                                  |
| `connections.set_default`    | `id`                                                                                                           | —                                                                                                                                  |
| `connections.check`          | `id`                                                                                                           | `connection` (version, identity, role, status)                                                                                     |
| `auth.browser_complete`      | `id, accessToken, refreshToken` (desktop sign-in result)                                                       | `connection`                                                                                                                       |
| `auth.sign_out`              | `id`                                                                                                           | `connection`                                                                                                                       |
| `services.list`              | `start_ms, end_ms`                                                                                             | `services[] {name, p99_ms, avg_ms, calls, callRate, errors, errorRate %}`                                                          |
| `service.overview`           | `service, start_ms, end_ms, step_s?`                                                                           | `latency[]` (p50/p90/p99 ms), `throughput[]` (ops/s), `errorRate[]` (%), `step_s`                                                  |
| `service.operations`         | `service, start_ms, end_ms`                                                                                    | `operations[] {name, p50_ms, p95_ms, p99_ms, calls, errors}`                                                                       |
| `traces.search`              | window, `service?, operation?, status? (error/ok), minDuration_ms?, maxDuration_ms?, filter?, limit?, offset?` | `traces[] {traceId, timestamp_ms, rootService, rootName, duration_ms, spanCount, errorCount}`, `nextOffset`                        |
| `trace.get`                  | `traceId, maxSpans?` (default 2000, max 10000)                                                                 | `trace {spans[] depth-first with depth, parentSpanId, start_ms, duration_ms, hasError, attributes, resource, events}`, `truncated` |
| `logs.search`                | window, `filter?, limit?, offset?, order?`                                                                     | `logs[] {id, timestamp_ms, severity, body, service, traceId, spanId, attributes, resources}`, `nextOffset`                         |
| `logs.tail.subscribe`        | `filter?`                                                                                                      | `subscriptionId`; then `signoz.logs.tail.batch` pushes                                                                             |
| `logs.tail.unsubscribe`      | `subscriptionId`                                                                                               | —                                                                                                                                  |
| `query.aggregate`            | window, `signal (traces/logs), aggregations[], filter?, groupBy?, requestType?, step_s?, limit?, orderBy?`     | `result` (see below)                                                                                                               |
| `metrics.list`               | window, `search?, limit?`                                                                                      | `metrics[] {name, type, unit, description, temporality}`                                                                           |
| `metrics.query`              | window, `metricName, timeAggregation?, spaceAggregation?, groupBy?, filter?, step_s?, requestType?`            | `metric`, `result`                                                                                                                 |
| `dashboards.list`            | `search?, limit?, offset?`                                                                                     | `dashboards[] {id, title, tags, locked, source}`, `total`                                                                          |
| `dashboard.get`              | `id`                                                                                                           | `dashboard {variables[], panels[] {id, title, kind, unit, layout {x,y,w,h}, queryable, text}}`                                     |
| `dashboard.panel.query`      | window, `dashboardId, panelId, variables? {name: string[]}`                                                    | `panelId`, `result`                                                                                                                |
| `alerts.list`                | —                                                                                                              | `alerts[]` firing (name, severity, state, startsAt_ms, summary, labels)                                                            |
| `alert_rules.list`           | —                                                                                                              | `rules[] {id, name, state, severity, disabled, alertType}`                                                                         |
| `alert_rule.get`             | `id`                                                                                                           | `rule`, `definitionJson`                                                                                                           |
| `alert.history`              | window, `ruleId, limit?`                                                                                       | `entries[] {state, overallState, t_ms, value, labels}`                                                                             |
| `alert_rule.set_disabled`    | `id, disabled` — Editor/Admin only, else `read_only`                                                           | `rule`                                                                                                                             |
| `exceptions.list`            | window, `service?, exceptionType?, limit?, offset?, orderBy?`                                                  | `groups[] {groupId, type, message, service, count, firstSeen_ms, lastSeen_ms, lastSeenNs}`, `total`                                |
| `exception.get`              | `groupId, timestampNs` (the row's `lastSeenNs`)                                                                | `exception {type, message, stacktrace, traceId, spanId}`                                                                           |
| `fields.keys`                | `signal, search?, fieldContext?, metricName?, limit?`                                                          | `keys[] {name, fieldContext, fieldDataType}`, `complete`                                                                           |
| `fields.values`              | `signal, name, search?, metricName?, limit?`                                                                   | `values[]`, `complete`                                                                                                             |

Pushes: `signoz.connections.changed {connections, defaultId}` to every session while the plugin is
on; `signoz.logs.tail.batch {subscriptionId, logs (oldest first), error, errorCode}` every 2 s
while new lines arrive, at most three tails per session. Tails stop with the session.

`result` (`SignozQueryResult`): `kind` is `time_series` (`series[] {label, labels, aggregation,
query, points [{t_ms, v}]}` sorted by time), `scalar` (`columns[]` + `rows[][]`), or `raw`
(`records[]` of string maps). Aggregation columns are named by alias or expression, not SigNoz's
`__result_N`.

Cockpit mapping: Services → `services.list` + `service.overview` + `service.operations`;
Traces → `traces.search` + `trace.get` (related logs: `logs.search` with
`trace_id = '<id>'`); Logs → `logs.search` + `logs.tail.*`; Metrics → `metrics.list` +
`metrics.query`; Dashboards → `dashboards.list`, `dashboard.get`, one `dashboard.panel.query` per
queryable panel, `fields.values` for a `dynamic` variable's choices; Alerts → `alerts.list`,
`alert_rules.list`, `alert.history`; Exceptions → `exceptions.list` + `exception.get`. Hide every
write action unless the connection's `canWrite` is true.

## SigNoz API used

Verified against SigNoz v0.152.0 (route registrations under `pkg/apiserver/signozapiserver`,
`pkg/query-service/app/http_handler.go`; frontend clients under `frontend/src/api`).

| Purpose                                   | Endpoint                                                                               | Fallback for older SigNoz                              |
| ----------------------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| Version                                   | `GET /api/v1/version` (no auth)                                                        |                                                        |
| Who am I                                  | `GET /api/v2/users/me`, `GET /api/v1/service_accounts/me`                              | `GET /api/v1/user/me` (`role`)                         |
| Refresh session                           | `POST /api/v2/sessions/rotate`                                                         | `POST /api/v1/login {refreshToken}`                    |
| Sign out                                  | `DELETE /api/v2/sessions`                                                              |                                                        |
| Services, RED                             | `POST /api/v2/services {start, end}` (ns strings)                                      | `/api/v1/services`                                     |
| Top operations                            | `POST /api/v2/service/top_operations`                                                  | `/api/v1/service/top_operations`                       |
| Traces, logs, metrics, aggregates, panels | `POST /api/v5/query_range` (ms; `raw`, `trace`, `scalar`, `time_series`)               | none: `unsupported`                                    |
| Metric list / type                        | `GET /api/v2/metrics`, `GET /api/v2/metrics/metadata`                                  |                                                        |
| Dashboards                                | `GET /api/v2/dashboards`, `GET/PUT /api/v2/dashboards/{id}`, `POST /api/v2/dashboards` | `/api/v1/dashboards` (read only, panels `unsupported`) |
| Firing alerts                             | `GET /api/v1/alerts`                                                                   |                                                        |
| Alert rules                               | `GET /api/v3/rules`, `GET/PUT /api/v2/rules/{id}`, `POST /api/v2/rules`                | `/api/v1/rules`                                        |
| Alert history                             | `GET /api/v2/rules/{id}/history/timeline`                                              |                                                        |
| Exceptions                                | `POST /api/v1/listErrors`, `POST /api/v1/countErrors`, `GET /api/v1/errorFromGroupID`  |                                                        |
| Fields                                    | `GET /api/v1/fields/keys`, `GET /api/v1/fields/values`                                 |                                                        |

Gotchas:

- `GET /api/v1/user/me` exists in v0.152 but always fails; read the role from v2.
- `errorFromGroupID` matches the exact nanosecond timestamp. Pass `lastSeenNs`; JavaScript dates
  drop the nanoseconds.
- v5 time-series values come back unsorted, and alert-history fingerprints exceed 2^53.
- `query_range` substitutes dashboard variables passed in `variables`, including multi-value
  `IN $var` filters; the daemon sends the panel's defaults when the app sends none.
- Live tail polls `query_range` instead of `/api/v3/logs/livetail` (SSE over the v3 query format),
  re-reading a short overlap and dropping seen ids because logs reach ClickHouse late.

## Trying it locally

SigNoz installs through Foundry now (`deploy/` compose files are deprecated): download
`foundryctl` into a temp dir, `foundryctl forge -f casting.yaml` with `flavor: compose`,
`mode: docker`, `metastore.kind: sqlite`, then edit `pours/deployment/compose.yaml`: bind the
SigNoz port and OTLP 4317/4318 to `127.0.0.1` on free ports, keep ClickHouse unpublished, and set
`SIGNOZ_TOKENIZER_ROTATION_INTERVAL=3m` to exercise refresh quickly. Register the admin with
`POST /api/v1/register`, create a viewer with `POST /api/v2/users` (role `signoz-viewer`) plus a
reset-password token, and a read-only key with `POST /api/v1/service_accounts`,
`POST /api/v1/service_account_roles`, `POST /api/v1/service_accounts/{id}/keys`. Send OTLP/HTTP
JSON to the collector for sample data. `docker compose down -v` removes everything. Use a local
instance, never a company one, for tests.
