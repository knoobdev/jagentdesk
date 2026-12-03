import { z } from "zod";

// Wire schemas for the MCP Manager built-in (spec 46, ADR-0078). Names follow
// docs/rpc-namespacing.md: `mcp_manager.<noun>.<verb>.request|response`; pushes carry no direction
// suffix. The contract is documented in docs/mcp-manager.md ("Protocol").
//
// Secrets (OAuth tokens, refresh tokens, API keys, header and env values) travel only inbound
// (`connect.api_key`, `connect.complete` carries the one-time authorization code) and never appear
// on a response or push: fields report `set: true|false` only. The PKCE `code_verifier` never
// leaves the daemon. Status, kind and error-code fields are plain strings so a newer daemon can add
// a value without breaking older apps; the documented values are listed next to each field.
// Timestamps are epoch milliseconds (`_ms`).

// ── shared ──────────────────────────────────────────────────────────────

/**
 * Error codes the UI branches on: `not_found`, `invalid_input`, `not_official` (never an error,
 * see `official`), `unsupported_link` (cannot read an install source from the link),
 * `already_installed`, `needs_sign_in`, `uses_api_key` (`connect.start` on a key-based server),
 * `no_sign_in` (server needs no sign-in), `flow_not_found` (unknown or expired `state`),
 * `timeout`, `cancelled`, `oauth_error`, `start_failed`, `unreachable`, `registry_error`.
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

// ── entities ────────────────────────────────────────────────────────────

/** One value the server needs to sign in: an env var (stdio) or an HTTP header (remote). */
const McpAuthFieldObject = z.object({
  name: z.string(),
  label: z.string(),
  description: z.string().nullable(),
  /** `env` | `header`. */
  kind: z.string(),
  required: z.boolean(),
  /** Hide typed characters. */
  secret: z.boolean(),
  /** A value is stored on the daemon. The value itself never travels outbound. */
  set: z.boolean(),
});
export type McpAuthField = z.infer<typeof McpAuthFieldObject>;
export const McpAuthFieldSchema: z.ZodType<McpAuthField> = McpAuthFieldObject;

const McpAuthStateObject = z.object({
  /** `none` | `oauth` | `api_key` (header or env values). */
  kind: z.string(),
  /** OAuth: a token is stored. api_key: every required field is set. none: true. */
  connected: z.boolean(),
  fields: z.array(McpAuthFieldSchema).optional(),
});
export type McpAuthState = z.infer<typeof McpAuthStateObject>;
export const McpAuthStateSchema: z.ZodType<McpAuthState> = McpAuthStateObject;

const McpToolAnnotationsObject = z.object({
  title: z.string().optional(),
  readOnlyHint: z.boolean().optional(),
  destructiveHint: z.boolean().optional(),
  idempotentHint: z.boolean().optional(),
  openWorldHint: z.boolean().optional(),
});
export type McpToolAnnotations = z.infer<typeof McpToolAnnotationsObject>;
export const McpToolAnnotationsSchema: z.ZodType<McpToolAnnotations> = McpToolAnnotationsObject;

const McpToolObject = z.object({
  /** The server's own tool name. */
  name: z.string(),
  /** The real-tool name agents see: `mcp__<id>__<tool>`, normalized, at most 64 characters. */
  agentToolName: z.string(),
  description: z.string().nullable(),
  annotations: McpToolAnnotationsSchema.optional(),
  /** Calls raise the permission card (spec 46.5: destructiveHint, or a risky name). */
  needsApproval: z.boolean(),
});
export type McpTool = z.infer<typeof McpToolObject>;
export const McpToolSchema: z.ZodType<McpTool> = McpToolObject;

const McpServerSummaryObject = z.object({
  /** `[a-z0-9_]`, at most 24 characters; the `<id>` in `mcp__<id>__<tool>`. */
  id: z.string(),
  name: z.string(),
  publisher: z.string().nullable(),
  /** Registry page, repository, vendor page or the pasted link. */
  sourceUrl: z.string().nullable(),
  /** `registry` | `link` | `command` | `url`. */
  sourceKind: z.string(),
  /** Official MCP Registry entry, or the vendor's own domain/GitHub org. */
  official: z.boolean(),
  /** Pinned package version, or the registry version of a remote server. */
  version: z.string().nullable(),
  /** `stdio` | `remote`. */
  transport: z.string(),
  /** Remote only: `streamable-http` | `sse`. */
  remoteTransport: z.string().nullable(),
  /** stdio: the exact command line the daemon runs (display only). */
  command: z.string().nullable(),
  /** remote: the server URL. */
  url: z.string().nullable(),
  /** `ready` | `needs_sign_in` | `starting` | `error` | `stopped`. */
  status: z.string(),
  lastError: z.string().nullable(),
  /** One line; from the registry, the server's `instructions` and tools; the user can edit it. */
  useWhen: z.string(),
  useWhenEdited: z.boolean(),
  toolCount: z.number().int(),
  /** Agents whose "using" list holds this server. */
  agentIds: z.array(z.string()),
  auth: McpAuthStateSchema,
  installedAt_ms: z.number(),
  /**
   * Set for a server a built-in ships (FigCraft's `figcraft`, spec 48.4): listed while that
   * built-in is on, its command cannot be edited or removed, and every agent gets its tools.
   */
  builtinPluginId: z.string().nullable().optional(),
});
export type McpServerSummary = z.infer<typeof McpServerSummaryObject>;
export const McpServerSummarySchema: z.ZodType<McpServerSummary> = McpServerSummaryObject;

const McpServerDetailObject = McpServerSummaryObject.extend({
  tools: z.array(McpToolSchema),
  /** The server's `instructions` from `initialize`, when it sends them. */
  instructions: z.string().nullable(),
});
export type McpServerDetail = z.infer<typeof McpServerDetailObject>;
export const McpServerDetailSchema: z.ZodType<McpServerDetail> = McpServerDetailObject;

/**
 * What the install approval card shows (spec 46.3). The same card answers an agent's
 * `mcp_install` (inside an AgentPermissionRequest, `metadata.mcpInstall`) and Settings →
 * "Add MCP server" (`install.resolve`).
 */
const McpInstallCardObject = z.object({
  /** The id the server gets once installed. */
  id: z.string(),
  name: z.string(),
  publisher: z.string().nullable(),
  sourceUrl: z.string().nullable(),
  /** false → the card shows "Not from an official source" in the warning color. */
  official: z.boolean(),
  /** `stdio` (card "Type": "Local command") | `remote` ("Remote server"). */
  transport: z.string(),
  /** stdio: the exact command line, pinned version (`npx -y pkg@1.2.3`, `uvx pkg==1.2.3`, `docker run …`). */
  command: z.string().nullable(),
  /** remote: the server URL. */
  url: z.string().nullable(),
  version: z.string().nullable(),
  /** "Needs" row: labels of the values the server asks for (env vars, headers, "Sign-in (OAuth)"). */
  needs: z.array(z.string()),
  /** "Runs on {{host}}". */
  host: z.string(),
  /** Installing replaces an installed server with this id (an update). */
  replaces: z.boolean(),
  /** The installed version an update replaces; the title reads "Update {{name}} MCP to {{version}}?". */
  previousVersion: z.string().nullable().optional(),
});
export type McpInstallCard = z.infer<typeof McpInstallCardObject>;
export const McpInstallCardSchema: z.ZodType<McpInstallCard> = McpInstallCardObject;

/** One `mcp_search` / `registry.search` result. */
const McpCandidateObject = z.object({
  /** Registry name, `com.vendor/server` or `io.github.user/server`. */
  registryName: z.string(),
  description: z.string().nullable(),
  /** Namespace owner verified by the registry (reverse-DNS or GitHub). */
  verified: z.boolean(),
  card: McpInstallCardSchema,
});
export type McpCandidate = z.infer<typeof McpCandidateObject>;
export const McpCandidateSchema: z.ZodType<McpCandidate> = McpCandidateObject;

const McpLogLineObject = z.object({
  t_ms: z.number(),
  /** `stderr` | `stdout` | `event`. */
  stream: z.string(),
  /** Secrets are replaced with `[redacted]`. */
  text: z.string(),
});
export type McpLogLine = z.infer<typeof McpLogLineObject>;
export const McpLogLineSchema: z.ZodType<McpLogLine> = McpLogLineObject;

// ── agent-facing payloads the app renders ───────────────────────────────

/**
 * `AgentPermissionRequest.metadata` of the install card. The request also carries
 * title `Install {{name}} MCP?`, a plain-text description (older apps) and actions
 * `install` (allow, primary) / `cancel` (deny).
 */
export const McpInstallPermissionMetadataSchema = z.object({ mcpInstall: McpInstallCardSchema });
/** `AgentPermissionRequest.metadata` of a destructive MCP tool call (spec 46.5). */
export const McpToolCallPermissionMetadataSchema = z.object({
  mcpToolCall: z.object({
    serverId: z.string(),
    serverName: z.string(),
    tool: z.string(),
    destructive: z.boolean(),
  }),
});

/** Plugin timeline items: `pluginId: "mcp-manager"`, `version: 1`. */
export const MCP_MANAGER_TIMELINE_PLUGIN_ID = "mcp-manager";
/** The Connect card (spec 46.4); live state comes from `mcp_manager.connect.finished`. */
export const MCP_CONNECT_TIMELINE_KIND = "mcp_manager.connect";
/** `{{name}} connected · {{n}} tools`. */
export const MCP_CONNECTED_TIMELINE_KIND = "mcp_manager.connected";
export const McpConnectTimelineDataSchema = z.object({
  mcpId: z.string(),
  name: z.string(),
  /** `oauth` | `api_key`. */
  auth: z.string(),
  fields: z.array(McpAuthFieldSchema).optional(),
});
export type McpConnectTimelineData = z.infer<typeof McpConnectTimelineDataSchema>;
export const McpConnectedTimelineDataSchema = z.object({
  mcpId: z.string(),
  name: z.string(),
  toolCount: z.number().int(),
});
export type McpConnectedTimelineData = z.infer<typeof McpConnectedTimelineDataSchema>;

/** The deep link a phone/remote client receives after sign-in (relay page or the provider). */
export const MCP_OAUTH_DEEP_LINK = "jagentdesk://mcp/oauth";

// ── servers ─────────────────────────────────────────────────────────────

export const McpManagerServersListRequestSchema = request("mcp_manager.servers.list.request", {});
export const McpManagerServersListResponseSchema = response("mcp_manager.servers.list.response", {
  servers: z.array(McpServerSummarySchema),
});

export const McpManagerServersGetRequestSchema = request("mcp_manager.servers.get.request", {
  id: z.string(),
});
export const McpManagerServersGetResponseSchema = response("mcp_manager.servers.get.response", {
  server: McpServerDetailSchema.nullable(),
});

export const McpManagerServersLogsRequestSchema = request("mcp_manager.servers.logs.request", {
  id: z.string(),
  /** Newest lines, at most 1000. */
  limit: z.number().int().optional(),
});
export const McpManagerServersLogsResponseSchema = response("mcp_manager.servers.logs.response", {
  lines: z.array(McpLogLineSchema),
});

export const McpManagerServersUpdateRequestSchema = request("mcp_manager.servers.update.request", {
  id: z.string(),
  /** null → back to the generated text. */
  useWhen: z.string().nullable().optional(),
});
export const McpManagerServersUpdateResponseSchema = response(
  "mcp_manager.servers.update.response",
  { server: McpServerSummarySchema.nullable() },
);

export const McpManagerServersRestartRequestSchema = request(
  "mcp_manager.servers.restart.request",
  { id: z.string() },
);
export const McpManagerServersRestartResponseSchema = response(
  "mcp_manager.servers.restart.response",
  { server: McpServerSummarySchema.nullable() },
);

/** Stops the process, deletes its secrets, drops it from every agent from their next turn. */
export const McpManagerServersRemoveRequestSchema = request("mcp_manager.servers.remove.request", {
  id: z.string(),
});
export const McpManagerServersRemoveResponseSchema = response(
  "mcp_manager.servers.remove.response",
  {},
);

/** Deletes stored tokens/values; the server goes to `needs_sign_in`. */
export const McpManagerServersDisconnectRequestSchema = request(
  "mcp_manager.servers.disconnect.request",
  { id: z.string() },
);
export const McpManagerServersDisconnectResponseSchema = response(
  "mcp_manager.servers.disconnect.response",
  { server: McpServerSummarySchema.nullable() },
);

// ── registry and install ────────────────────────────────────────────────

export const McpManagerRegistrySearchRequestSchema = request(
  "mcp_manager.registry.search.request",
  { query: z.string(), limit: z.number().int().optional() },
);
export const McpManagerRegistrySearchResponseSchema = response(
  "mcp_manager.registry.search.response",
  { candidates: z.array(McpCandidateSchema) },
);

/** A registry name or link, a GitHub/vendor page, a command line, or a server URL. */
export const McpManagerInstallResolveRequestSchema = request(
  "mcp_manager.install.resolve.request",
  { input: z.string() },
);
export const McpManagerInstallResolveResponseSchema = response(
  "mcp_manager.install.resolve.response",
  {
    /** Pass to `install.confirm` / `install.cancel`; valid for 10 minutes. */
    token: z.string().nullable(),
    card: McpInstallCardSchema.nullable(),
    /** Already installed on this host (same source and version): no card, token and card are null. */
    installed: McpServerSummarySchema.nullable().optional(),
  },
);

export const McpManagerInstallConfirmRequestSchema = request(
  "mcp_manager.install.confirm.request",
  { token: z.string() },
);
export const McpManagerInstallConfirmResponseSchema = response(
  "mcp_manager.install.confirm.response",
  { server: McpServerSummarySchema.nullable() },
);

export const McpManagerInstallCancelRequestSchema = request("mcp_manager.install.cancel.request", {
  token: z.string(),
});
export const McpManagerInstallCancelResponseSchema = response(
  "mcp_manager.install.cancel.response",
  {},
);

// ── connect (sign-in) ───────────────────────────────────────────────────

/**
 * Starts OAuth (MCP Authorization: protected-resource metadata, DCR, PKCE S256).
 * `redirect: "loopback"` — the app runs on the daemon's machine (Electron with its local daemon):
 * `http://127.0.0.1:<port>/mcp/callback`, the daemon finishes alone. `deep_link` — any other
 * client: `jagentdesk://mcp/oauth`, or the relay hand-off page when the server refuses a custom
 * scheme; the client forwards `code`+`state` with `connect.complete`.
 */
export const McpManagerConnectStartRequestSchema = request("mcp_manager.connect.start.request", {
  id: z.string(),
  /** `loopback` | `deep_link`. */
  redirect: z.string(),
  /** The agent that asked (gets the "connected" row and a system note). */
  agentId: z.string().optional(),
});
export const McpManagerConnectStartResponseSchema = response("mcp_manager.connect.start.response", {
  flowId: z.string().nullable(),
  /** Open in the system browser (desktop) or the phone's browser. */
  authorizeUrl: z.string().nullable(),
  /** `loopback` | `deep_link` | `relay`. */
  redirectKind: z.string().nullable(),
  expiresAt_ms: z.number().nullable(),
});

/** The client forwards what `jagentdesk://mcp/oauth?code=…&state=…` carried. */
export const McpManagerConnectCompleteRequestSchema = request(
  "mcp_manager.connect.complete.request",
  {
    state: z.string(),
    code: z.string().optional(),
    error: z.string().optional(),
    errorDescription: z.string().optional(),
  },
);
export const McpManagerConnectCompleteResponseSchema = response(
  "mcp_manager.connect.complete.response",
  { server: McpServerSummarySchema.nullable() },
);

export const McpManagerConnectCancelRequestSchema = request("mcp_manager.connect.cancel.request", {
  flowId: z.string(),
});
export const McpManagerConnectCancelResponseSchema = response(
  "mcp_manager.connect.cancel.response",
  {},
);

/** API key / header / env values from the Connect dialog; an empty string clears a value. */
export const McpManagerConnectApiKeyRequestSchema = request("mcp_manager.connect.api_key.request", {
  id: z.string(),
  values: z.record(z.string(), z.string()),
  agentId: z.string().optional(),
});
export const McpManagerConnectApiKeyResponseSchema = response(
  "mcp_manager.connect.api_key.response",
  { server: McpServerSummarySchema.nullable() },
);

// ── per agent ───────────────────────────────────────────────────────────

export const McpManagerAgentListRequestSchema = request("mcp_manager.agent.list.request", {
  agentId: z.string(),
});
export const McpManagerAgentListResponseSchema = response("mcp_manager.agent.list.response", {
  /** Ids in the agent's "using" list, in the order it added them. */
  ids: z.array(z.string()),
});

export const McpManagerAgentUseRequestSchema = request("mcp_manager.agent.use.request", {
  agentId: z.string(),
  id: z.string(),
});
export const McpManagerAgentUseResponseSchema = response("mcp_manager.agent.use.response", {
  ids: z.array(z.string()),
});

export const McpManagerAgentStopUsingRequestSchema = request(
  "mcp_manager.agent.stop_using.request",
  { agentId: z.string(), id: z.string() },
);
export const McpManagerAgentStopUsingResponseSchema = response(
  "mcp_manager.agent.stop_using.response",
  { ids: z.array(z.string()) },
);

// ── pushes ──────────────────────────────────────────────────────────────

/** Any installed server changed (install, status, auth, tools, use, remove). */
export const McpManagerChangedSchema = z.object({
  type: z.literal("mcp_manager.changed"),
  payload: z.object({ servers: z.array(McpServerSummarySchema) }),
});

export const McpManagerAgentChangedSchema = z.object({
  type: z.literal("mcp_manager.agent.changed"),
  payload: z.object({ agentId: z.string(), ids: z.array(z.string()) }),
});

export const McpManagerConnectFinishedSchema = z.object({
  type: z.literal("mcp_manager.connect.finished"),
  payload: z.object({
    flowId: z.string(),
    id: z.string(),
    ok: z.boolean(),
    /** On failure: `timeout` ("Sign-in timed out") | `cancelled` | `error`. */
    reason: z.string().nullable(),
    error: z.string().nullable(),
    toolCount: z.number().int().nullable(),
  }),
});

// ── unions ──────────────────────────────────────────────────────────────

export const McpManagerRequestSchemas = [
  McpManagerServersListRequestSchema,
  McpManagerServersGetRequestSchema,
  McpManagerServersLogsRequestSchema,
  McpManagerServersUpdateRequestSchema,
  McpManagerServersRestartRequestSchema,
  McpManagerServersRemoveRequestSchema,
  McpManagerServersDisconnectRequestSchema,
  McpManagerRegistrySearchRequestSchema,
  McpManagerInstallResolveRequestSchema,
  McpManagerInstallConfirmRequestSchema,
  McpManagerInstallCancelRequestSchema,
  McpManagerConnectStartRequestSchema,
  McpManagerConnectCompleteRequestSchema,
  McpManagerConnectCancelRequestSchema,
  McpManagerConnectApiKeyRequestSchema,
  McpManagerAgentListRequestSchema,
  McpManagerAgentUseRequestSchema,
  McpManagerAgentStopUsingRequestSchema,
] as const;

export const McpManagerResponseSchemas = [
  McpManagerServersListResponseSchema,
  McpManagerServersGetResponseSchema,
  McpManagerServersLogsResponseSchema,
  McpManagerServersUpdateResponseSchema,
  McpManagerServersRestartResponseSchema,
  McpManagerServersRemoveResponseSchema,
  McpManagerServersDisconnectResponseSchema,
  McpManagerRegistrySearchResponseSchema,
  McpManagerInstallResolveResponseSchema,
  McpManagerInstallConfirmResponseSchema,
  McpManagerInstallCancelResponseSchema,
  McpManagerConnectStartResponseSchema,
  McpManagerConnectCompleteResponseSchema,
  McpManagerConnectCancelResponseSchema,
  McpManagerConnectApiKeyResponseSchema,
  McpManagerAgentListResponseSchema,
  McpManagerAgentUseResponseSchema,
  McpManagerAgentStopUsingResponseSchema,
] as const;

export const McpManagerPushSchemas = [
  McpManagerChangedSchema,
  McpManagerAgentChangedSchema,
  McpManagerConnectFinishedSchema,
] as const;

export const MCP_MANAGER_REQUEST_TYPES = McpManagerRequestSchemas.map(
  (schema) => schema.shape.type.value,
) as readonly McpManagerRequest["type"][];

export type McpManagerRequest = z.infer<(typeof McpManagerRequestSchemas)[number]>;
export type McpManagerResponse = z.infer<(typeof McpManagerResponseSchemas)[number]>;
export type McpManagerPush = z.infer<(typeof McpManagerPushSchemas)[number]>;
