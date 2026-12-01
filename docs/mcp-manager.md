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
| `install.resolve`           | `input` (registry name/link, URL, command)    | `token, card: McpInstallCard`                      | `daemon.manage`   |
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
