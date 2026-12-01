# MCP Manager

The `mcp-manager` built-in ("MCP servers", on by default) lets an agent on any provider find,
install (with your approval), sign in to and use any MCP server. Spec 46, ADR-0078 in the spec
repo. The daemon is the MCP client: an installed server belongs to the host, so it is installed
and signed in once and every agent on the host can use it. Provider MCP config (`~/.claude`,
Codex `mcp_servers`, OpenCode config) is never touched; tools reach agents through the JAgentDesk
tool path (spec 04 §27b), so every provider gets them.

## Protocol

Schemas: `packages/protocol/src/mcp-manager/rpc-schemas.ts`
(`@jagentdesk/protocol/mcp-manager/rpc-schemas`). Client entry point:
`client.mcpManager(type, params)`, gated on `server_info.features.mcpManager`. A turned-off plugin
answers `plugin_disabled`. Every response payload carries `requestId`, `error` and `errorCode`
(values listed on `errorFields`).

Secrets travel only inbound: `connect.api_key` values and the one-time OAuth `code` in
`connect.complete`. Responses and pushes report `set` / `connected` flags only. The PKCE
`code_verifier` never leaves the daemon.

| RPC (`mcp_manager.` prefix) | Request                                       | Response                                           | Permission        |
| --------------------------- | --------------------------------------------- | -------------------------------------------------- | ----------------- |
| `servers.list`              | —                                             | `servers: McpServerSummary[]`                      | `daemon.read`     |
| `servers.get`               | `id`                                          | `server: McpServerDetail` (adds `tools`)           | `daemon.read`     |
| `servers.logs`              | `id, limit?`                                  | `lines: {t_ms, stream, text}[]`, redacted          | `daemon.read`     |
| `servers.update`            | `id, useWhen` (null resets)                   | `server`                                           | `daemon.manage`   |
| `servers.restart`           | `id`                                          | `server`                                           | `daemon.manage`   |
| `servers.remove`            | `id`                                          | —                                                  | `daemon.manage`   |
| `servers.disconnect`        | `id`                                          | `server` (now `needs_sign_in`)                     | `daemon.manage`   |
| `registry.search`           | `query, limit?`                               | `candidates: {registryName, verified, card}[]`     | `daemon.read`     |
| `install.resolve`           | `input` (registry name/link, URL, command)    | `token, card: McpInstallCard`, or `installed`      | `daemon.manage`   |
| `install.confirm`           | `token`                                       | `server`                                           | `daemon.manage`   |
| `install.cancel`            | `token`                                       | —                                                  | `daemon.manage`   |
| `connect.start`             | `id, redirect: loopback\|deep_link, agentId?` | `flowId, authorizeUrl, redirectKind, expiresAt_ms` | `daemon.manage`   |
| `connect.complete`          | `state, code?, error?, errorDescription?`     | `server`                                           | `daemon.manage`   |
| `connect.cancel`            | `flowId`                                      | —                                                  | `daemon.manage`   |
| `connect.api_key`           | `id, values, agentId?`                        | `server`                                           | `daemon.manage`   |
| `agent.list`                | `agentId`                                     | `ids`                                              | `workspace.read`  |
| `agent.use`                 | `agentId, id`                                 | `ids`                                              | `workspace.write` |
| `agent.stop_using`          | `agentId, id`                                 | `ids`                                              | `workspace.write` |

Pushes: `mcp_manager.changed {servers}` after any change, `mcp_manager.agent.changed {agentId,
ids}`, `mcp_manager.connect.finished {flowId, id, ok, reason, error, toolCount}` (`reason`:
`timeout`, `cancelled`, `error`).

Status values: `ready`, `needs_sign_in`, `starting`, `error`, `stopped` (idle stop after 10
minutes; the next call starts it again). `auth.kind`: `none`, `oauth`, `api_key`.

### Cards in the agent's chat

- **Install** (spec 46.3) is an `AgentPermissionRequest` through the single permission gate
  (ADR-0046), so it sits in pending permissions and any device can answer it. Title
  `Install {{name}} MCP?`, actions `install` (allow, primary) and `cancel` (deny),
  `metadata.mcpInstall: McpInstallCard`. It always asks, even in unattended modes.
- **Destructive tool call** (spec 46.5): a permission request with
  `metadata.mcpToolCall {serverId, serverName, tool, destructive}`.
- **Connect** (spec 46.4): a plugin timeline item, `pluginId: "mcp-manager"`, kind
  `mcp_manager.connect`, data `{mcpId, name, auth, fields?}`. The card calls `connect.start` or
  `connect.api_key`; live state comes from `mcp_manager.connect.finished`.
- **Connected**: kind `mcp_manager.connected`, data `{mcpId, name, toolCount}` →
  "{{name}} connected · {{n}} tools".

### Redirects

`redirect: "loopback"` only from the Electron app talking to its own local daemon: the daemon
listens on `http://127.0.0.1:<ephemeral>/mcp/callback` for five minutes, once, and finishes alone.
Any other client sends `deep_link`: the daemon registers `jagentdesk://mcp/oauth` through Dynamic
Client Registration, or, when the server refuses a custom scheme, the relay hand-off page
`https://<relay>/mcp/oauth/callback`, which only redirects `code` and `state` to the deep link and
stores nothing. The app forwards them with `connect.complete`; the daemon exchanges the code.

## How tools reach every provider

The built-in installs its tools in the `integrations` slot of the JAgentDesk tool catalog
(`plugins/mcp-manager/server/agent-tools.ts`): `mcp_catalog`, `mcp_search`, `mcp_install`, `mcp_use`,
`mcp_stop_using`, `mcp_connect`, `mcp_status`, `mcp_call`, plus `mcp__<id>__<tool>` for every server in
the calling agent's "using" list. They ride the same `/mcp/agents` server as every other JAgentDesk
tool, so no provider config is written.

A runtime reads its tool list once. Two host hooks make the real tools follow the "using" list
without a new session (spec 04 §27b.1):

- `host.agentLaunchHints` gets the `agentId`. The MCP block lists the servers the agent uses with
  their tool counts and the installed servers it does not use. When the block changes (use, stop
  using, install, remove, new tool list), the agent manager sees different launch hints at the start
  of the next turn and resumes the same native session with the new tools. Keep volatile state
  (status, idle stops) out of the block, or every idle stop would restart runtimes.
- `host.agentToolsVersion` adds a per-agent string to the tool catalog cache key
  (`agent-tool-catalog-cache.ts`), so the catalog is rebuilt when the list changes.

`mcp_call` covers the current turn: it works on any installed server at once.

The system block is built from stored data only: registry description, the server's
`instructions`, tool names, and the user's "Use when" edit. No model call.

## Servers, secrets and processes

- Records: `$JAGENTDESK_HOME/mcp/servers.json` (launch spec with the pinned version, declared fields,
  cached tools, "Use when"), `$JAGENTDESK_HOME/mcp/agents.json` (each agent's "using" list). Neither
  holds a secret.
- Secrets: the built-in secret store (`$JAGENTDESK_HOME/builtin-plugins/secrets.json`, AES-GCM) under
  `mcp-manager/<id>/…` — `oauth.tokens`, `oauth.client` (the DCR registration and its redirect
  URI), `value.<field>`. Remove deletes all of them.
- A stdio server runs as the daemon's user with cwd and `HOME` = `$JAGENTDESK_HOME/mcp/<id>/`, its
  declared env, its stored values, and the SDK's inherited `PATH`, `USER`, `LOGNAME`, `SHELL`,
  `TERM`. Secrets go through env, never argv (OCI images get `-e NAME`).
- Remote servers must use HTTPS unless the host is loopback. Streamable HTTP first; a 404/405 on
  the first POST falls back to legacy SSE when the source did not say which.
- Sessions start on demand, reconnect once on a dropped session, and stop after 10 idle minutes.
- The log ring buffer (500 lines: stderr, lifecycle events) replaces every secret value the daemon
  has read and common token shapes with `[redacted]` before storing a line.

## Install sources

`registry.ts` reads the official MCP Registry: `GET /v0.1/servers?search=&limit=&version=latest`
and `GET /v0.1/servers/<url-encoded name>/versions/latest`. A remote entry wins over packages;
packages prefer npm, then PyPI, then OCI. An entry without a version gets the current npm
(`/<name>/latest`) or PyPI (`/pypi/<name>/json`) version pinned at install. `official` is true for registry entries and for a server URL whose origin
the registry lists; everything else shows "Not from an official source". `verified` (search
results only) means the namespace matches the server's domain or GitHub owner.

A server is installed once per host. Before any card, `installedMatch` in `service.ts` compares
the plan with every record: registry name, then normalized remote URL, then the pinned stdio
package (`npx`/`bunx`, `uvx`, `docker` image), then the exact command and arguments. Same source
and version: no card; `mcp_install` answers "{{name}} is already installed — call mcp_use" and
`install.resolve` returns `installed` (Settings opens that server). Another pinned version is an
update: the card keeps the installed id, sets `replaces` and `previousVersion`, is titled "Update
{{name}} MCP to {{version}}?", and approving it replaces the record.

## Testing

- Unit: `plugins/mcp-manager/server/service.test.ts` against real local fixtures in
  `test-support/`: a stdio server (`stdio-server.mjs`), a Streamable HTTP server with its own OAuth
  2.1 authorization server (RFC 9728/8414 metadata, DCR, PKCE S256 only, refresh), and a fake
  registry.
- Acceptance: `plugins/mcp-manager/server/acceptance.e2e.test.ts` runs spec 46.7 on an in-process
  daemon. Agents are the fake `claude`/`codex`/`opencode` clients and the `mock` provider; their
  `mcp-script:` prompt lines (`call <tool> <json>`, `list tools`, `show instructions`,
  `agent/providers/mock-mcp-script.ts`) call tools through the injected MCP server like a real
  provider's MCP client. Point a daemon at the fixtures with `JAGENTDESK_MCP_REGISTRY_URL`,
  `JAGENTDESK_MCP_NPM_REGISTRY_URL`, `JAGENTDESK_MCP_PYPI_URL`, `JAGENTDESK_MCP_GITHUB_RAW_URL`.
- `npx tsx plugins/mcp-manager/server/test-support/serve-fixtures.ts` starts every fixture and
  prints the env and mock prompts for a manual or screenshot run.
- The relay hand-off route is `packages/relay/src/mcp-oauth-handoff.ts`; try it with
  `wrangler dev --local`, never a deploy.
