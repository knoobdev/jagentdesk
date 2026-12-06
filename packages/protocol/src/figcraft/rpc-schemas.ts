import { z } from "zod";

// Wire schemas for the FigCraft built-in (spec 48, ADR-0086). Names follow docs/rpc-namespacing.md:
// `figcraft.<noun>.<verb>.request|response`; pushes carry no direction suffix. The contract is
// documented in docs/figcraft.md.
//
// File bytes travel base64 (`bytesBase64`). Figma tokens and OAuth client secrets travel only
// inbound (`figma.accounts.connect`) and never appear on a response or push. Status, kind and
// error-code fields are plain strings so a newer daemon can add a value without breaking older
// apps; the documented values are listed next to each field. Timestamps are epoch milliseconds
// (`_ms`).

// ── shared ──────────────────────────────────────────────────────────────

/**
 * Error codes the UI branches on: `not_installed`, `not_found`, `invalid_input`, `conflict`
 * (the file changed on disk since `expectedMtime_ms`), `outside_roots` (path is not in a
 * workspace or Designs), `render_failed`, `empty_page`, `figma_error`, `auth_failed`,
 * `needs_reauth`, `rate_limited`, `network`, `unavailable` (no Claude Code/Codex for Save to
 * Figma), `needs_sign_in` (Save to Figma not allowed yet), `version_changed`.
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

// ── install ─────────────────────────────────────────────────────────────

export const FigcraftWebFileSchema = z.object({
  /** Path inside the web bundle (`index.html`, `figcraft-web-<hash>.js`, `snippets/…`). */
  name: z.string(),
  size: z.number(),
  sha256: z.string(),
});
export type FigcraftWebFile = z.infer<typeof FigcraftWebFileSchema>;

export const FigcraftStatusSchema = z.object({
  /** `idle` | `downloading` | `verifying` | `ready` | `failed` | `unsupported` (no build for this OS/arch). */
  state: z.string(),
  /** The pinned FigCraft version (`0.19.0`). */
  version: z.string(),
  os: z.string(),
  arch: z.string(),
  receivedBytes: z.number().nullable(),
  totalBytes: z.number().nullable(),
  /** Set while `failed`: network error or hash mismatch, user-facing. */
  error: z.string().nullable(),
  /** Files of the web build the app loads through `figcraft.web.get_asset` (ready only). */
  webFiles: z.array(FigcraftWebFileSchema),
  /** Host folder for designs that belong to no workspace. */
  designsDir: z.string().nullable(),
});
export type FigcraftStatus = z.infer<typeof FigcraftStatusSchema>;

export const FigcraftGetStatusRequestSchema = request("figcraft.get_status.request", {});
export const FigcraftGetStatusResponseSchema = response("figcraft.get_status.response", {
  status: FigcraftStatusSchema.nullable(),
});

export const FigcraftInstallRetryRequestSchema = request("figcraft.install.retry.request", {});
export const FigcraftInstallRetryResponseSchema = response("figcraft.install.retry.response", {
  status: FigcraftStatusSchema.nullable(),
});

// ── files ───────────────────────────────────────────────────────────────

export const FigcraftFileSchema = z.object({
  /** Absolute host path. */
  path: z.string(),
  name: z.string(),
  /** `workspace` | `designs` | `figma`. */
  source: z.string(),
  /** Workspace id for `workspace`, account id for `figma`. */
  groupId: z.string().nullable(),
  /** Workspace name, `Designs`, or the Figma team name. */
  groupLabel: z.string(),
  mtime_ms: z.number(),
  size: z.number(),
  /** Figma working copies: the file key on figma.com. */
  figmaFileKey: z.string().nullable().optional(),
});
export type FigcraftFile = z.infer<typeof FigcraftFileSchema>;

export const FigcraftFilesListRequestSchema = request("figcraft.files.list.request", {
  workspaceId: z.string().nullable().optional(),
  query: z.string().optional(),
});
export const FigcraftFilesListResponseSchema = response("figcraft.files.list.response", {
  files: z.array(FigcraftFileSchema),
});

export const FigcraftFilesReadRequestSchema = request("figcraft.files.read.request", {
  path: z.string(),
  /** A page name: the bytes open on that page in the editor (spec 48.2, a page tile). */
  page: z.string().nullable().optional(),
  /** A page kept in parts (spec 48.2a): the part to open, from 1 (the first when omitted). */
  part: z.number().nullable().optional(),
  /**
   * Spec 48.2c: answer with `downloadToken` for the daemon's HTTP download route instead of
   * `bytesBase64` (clients on a direct connection; the page is then chosen in the editor).
   */
  stream: z.boolean().optional(),
});
export const FigcraftFilesReadResponseSchema = response("figcraft.files.read.response", {
  name: z.string(),
  bytesBase64: z.string().nullable(),
  mtime_ms: z.number().nullable(),
  /** One-time token for `GET /api/files/download?token=` (a `stream` request). */
  downloadToken: z.string().nullable().optional(),
  size: z.number().nullable().optional(),
  /**
   * A Figma file kept page by page (spec 48.2c): the page these bytes are (a document of that
   * page only), and every page's name. Null for any other design.
   */
  page: z.string().nullable().optional(),
  pages: z.array(z.string()).nullable().optional(),
  /** The part of `page` these bytes are, for a page kept in parts (spec 48.2a). */
  part: z.number().nullable().optional(),
});

export const FigcraftFilesWriteRequestSchema = request("figcraft.files.write.request", {
  path: z.string(),
  bytesBase64: z.string(),
  /** The mtime the editor opened; a newer file on disk answers `conflict` unless omitted. */
  expectedMtime_ms: z.number().nullable().optional(),
  /** A Figma file kept page by page: the page these bytes are (`files.read`'s `page`). */
  page: z.string().nullable().optional(),
  /** Its part (`files.read`'s `part`). */
  part: z.number().nullable().optional(),
});
export const FigcraftFilesWriteResponseSchema = response("figcraft.files.write.response", {
  mtime_ms: z.number().nullable(),
});

export const FigcraftFilesCreateRequestSchema = request("figcraft.files.create.request", {
  name: z.string(),
  /** Omitted or null: the host's Designs folder. */
  workspaceId: z.string().nullable().optional(),
});
export const FigcraftFilesCreateResponseSchema = response("figcraft.files.create.response", {
  file: FigcraftFileSchema.nullable(),
});

export const FigcraftFilesImportRequestSchema = request("figcraft.files.import.request", {
  /** Source file name with its extension: `.figcraft`, `.fig`, `.json`, `.svg`. */
  name: z.string(),
  bytesBase64: z.string(),
  workspaceId: z.string().nullable().optional(),
});
export const FigcraftFilesImportResponseSchema = response("figcraft.files.import.response", {
  file: FigcraftFileSchema.nullable(),
});

export const FigcraftPageSchema = z.object({
  id: z.number(),
  name: z.string(),
  nodes: z.number(),
  /**
   * Spec 48.2a: a page too heavy to open whole is listed once per part, split by top-level
   * frame (`Part n of m · frames`); `nodes` is the part's.
   */
  part: z
    .object({ n: z.number(), m: z.number(), frames: z.array(z.string()) })
    .nullable()
    .optional(),
});
export type FigcraftPage = z.infer<typeof FigcraftPageSchema>;

export const FigcraftFilesInspectRequestSchema = request("figcraft.files.inspect.request", {
  path: z.string(),
});
export const FigcraftFilesInspectResponseSchema = response("figcraft.files.inspect.response", {
  name: z.string(),
  pages: z.array(FigcraftPageSchema),
  mtime_ms: z.number().nullable(),
});

export const FigcraftRenderRequestSchema = request("figcraft.render.request", {
  path: z.string(),
  /** Page name; omitted: the first page. */
  page: z.string().nullable().optional(),
  /** A page kept in parts: the part (the first when omitted). */
  part: z.number().nullable().optional(),
  scale: z.number(),
});
export const FigcraftRenderResponseSchema = response("figcraft.render.response", {
  pngBase64: z.string().nullable(),
  /** The page has nothing to draw (`errorCode` stays null). */
  empty: z.boolean(),
  mtime_ms: z.number().nullable(),
});

export const FigcraftExportRequestSchema = request("figcraft.export.request", {
  path: z.string(),
  /** `fig` | `png` | `svg` | `pdf`. */
  format: z.string(),
  /** A Figma file kept page by page: the page to export (the first page when omitted). */
  page: z.string().nullable().optional(),
  /** A page kept in parts: the part (the first when omitted). */
  part: z.number().nullable().optional(),
});
export const FigcraftExportResponseSchema = response("figcraft.export.response", {
  name: z.string(),
  bytesBase64: z.string().nullable(),
});

// ── web build ───────────────────────────────────────────────────────────

/** One slice of a web build file; the app asks for slices until `offset + length >= size`. */
export const FigcraftWebGetAssetRequestSchema = request("figcraft.web.get_asset.request", {
  name: z.string(),
  offset: z.number().optional(),
  length: z.number().optional(),
});
export const FigcraftWebGetAssetResponseSchema = response("figcraft.web.get_asset.response", {
  name: z.string(),
  version: z.string(),
  offset: z.number(),
  size: z.number(),
  bytesBase64: z.string().nullable(),
});

// ── Figma accounts ──────────────────────────────────────────────────────

export const FigcraftFigmaAccountSchema = z.object({
  id: z.string(),
  /**
   * `figma_web`: signed in with the desktop "Sign in to Figma" window (ADR-0089, the only way
   * from v0.12.13). `token` | `oauth` come only from older daemons.
   */
  method: z.string(),
  handle: z.string(),
  email: z.string().nullable(),
  /** `connected` | `sign_in_again` (Figma refused the stored sign-in) | `needs_reauth` (older). */
  authState: z.string(),
  teams: z.array(z.object({ id: z.string(), name: z.string() })),
  lastError: z.string().nullable(),
  createdAt_ms: z.number(),
  /**
   * Live sync like the Figma app (spec 48.2b, unofficial, opt-in): `off` | `not_signed_in` (on,
   * never signed in) | `sign_in_again` (Figma refused the stored sign-in) | `on` | `unavailable`.
   * Absent from older daemons (off).
   */
  liveSync: z.string().optional(),
  /** Why Live sync is unavailable or needs a new sign-in. */
  liveSyncError: z.string().nullable().optional(),
});
export type FigcraftFigmaAccount = z.infer<typeof FigcraftFigmaAccountSchema>;

export const FigcraftFigmaAccountsListRequestSchema = request(
  "figcraft.figma.accounts.list.request",
  {},
);
export const FigcraftFigmaAccountsListResponseSchema = response(
  "figcraft.figma.accounts.list.response",
  { accounts: z.array(FigcraftFigmaAccountSchema) },
);

/**
 * `method`: `token` (Personal access token in `token`), `oauth_begin` (private OAuth app
 * `clientId` + `clientSecret`; answers `authorizeUrl` + `attemptId`), `oauth_complete`
 * (`attemptId` with `code` + `state`, or the `pastedUrl` the browser landed on).
 */
export const FigcraftFigmaAccountsConnectRequestSchema = request(
  "figcraft.figma.accounts.connect.request",
  {
    method: z.string(),
    token: z.string().optional(),
    clientId: z.string().optional(),
    clientSecret: z.string().optional(),
    attemptId: z.string().optional(),
    code: z.string().optional(),
    state: z.string().optional(),
    pastedUrl: z.string().optional(),
  },
);
export const FigcraftFigmaAccountsConnectResponseSchema = response(
  "figcraft.figma.accounts.connect.response",
  {
    account: FigcraftFigmaAccountSchema.nullable(),
    attemptId: z.string().nullable(),
    authorizeUrl: z.string().nullable(),
    redirectUri: z.string().nullable(),
  },
);

export const FigcraftFigmaAccountsRemoveRequestSchema = request(
  "figcraft.figma.accounts.remove.request",
  { accountId: z.string() },
);
export const FigcraftFigmaAccountsRemoveResponseSchema = response(
  "figcraft.figma.accounts.remove.response",
  {},
);

/** Figma's REST API has no "my teams" list: the user adds a team by its URL or id. */
export const FigcraftFigmaTeamsAddRequestSchema = request("figcraft.figma.teams.add.request", {
  accountId: z.string(),
  team: z.string(),
});
export const FigcraftFigmaTeamsAddResponseSchema = response("figcraft.figma.teams.add.response", {
  account: FigcraftFigmaAccountSchema.nullable(),
});

export const FigcraftFigmaBrowseEntrySchema = z.object({
  id: z.string(),
  name: z.string(),
  /** `team` | `project` | `file`. */
  kind: z.string(),
  lastModified_ms: z.number().nullable(),
  thumbnailUrl: z.string().nullable(),
});
export type FigcraftFigmaBrowseEntry = z.infer<typeof FigcraftFigmaBrowseEntrySchema>;

export const FigcraftFigmaBrowseRequestSchema = request("figcraft.figma.browse.request", {
  accountId: z.string(),
  teamId: z.string().nullable().optional(),
  projectId: z.string().nullable().optional(),
  /** The account's recent files, newest first (gate: `features.figmaRecents`). */
  recents: z.boolean().optional(),
});
export const FigcraftFigmaBrowseResponseSchema = response("figcraft.figma.browse.response", {
  entries: z.array(FigcraftFigmaBrowseEntrySchema),
});

export const FigcraftFigmaOpenRequestSchema = request("figcraft.figma.open.request", {
  accountId: z.string(),
  /** A file key or a figma.com file URL. */
  fileKey: z.string(),
  pageIds: z.array(z.string()).optional(),
  /** The app's id for this import, for `figcraft.figma.open.cancel` and its progress pushes. */
  openId: z.string().optional(),
});
export const FigcraftFigmaOpenResponseSchema = response("figcraft.figma.open.response", {
  file: FigcraftFileSchema.nullable(),
  /** Figma nodes the FigCraft import left out (`note:` lines). */
  notes: z.array(z.string()),
  /** "Live sync is unavailable: …" when Live sync failed and the REST path opened the file. */
  notice: z.string().nullable().optional(),
  /** Pages Figma would not return (spec 48.2c); they open empty, the rest open normally. */
  pageErrors: z
    .array(
      z.object({
        pageId: z.string(),
        name: z.string(),
        error: z.string(),
        /** `too_large` | `forbidden` | `not_found` | `network` | …, for a readable message. */
        errorCode: z.string().nullable().optional(),
      }),
    )
    .optional(),
});

/** Stops an import in progress (spec 48.2c "Cancel"): nothing half-made is left behind. */
export const FigcraftFigmaOpenCancelRequestSchema = request("figcraft.figma.open.cancel.request", {
  openId: z.string(),
});
export const FigcraftFigmaOpenCancelResponseSchema = response(
  "figcraft.figma.open.cancel.response",
  { cancelled: z.boolean() },
);

export const FigcraftFigmaNotSavedSchema = z.object({
  nodeId: z.string().nullable(),
  nodeName: z.string(),
  reason: z.string(),
});
export type FigcraftFigmaNotSaved = z.infer<typeof FigcraftFigmaNotSavedSchema>;

export const FigcraftFigmaSaveRequestSchema = request("figcraft.figma.save.request", {
  path: z.string(),
  /** "Save anyway": apply although the Figma file has a newer version. */
  force: z.boolean().optional(),
});
export const FigcraftFigmaSaveResponseSchema = response("figcraft.figma.save.response", {
  /** `saved` | `nothing_to_save` | `version_changed` | `unavailable` | `needs_sign_in` | `failed`. */
  outcome: z.string(),
  batchesDone: z.number(),
  batchesTotal: z.number(),
  notSaved: z.array(FigcraftFigmaNotSavedSchema),
  fileUrl: z.string().nullable(),
  /** "Live sync is unavailable: …" when Live sync failed and the official path ran. */
  notice: z.string().nullable().optional(),
});

export const FigcraftFigmaCommentSchema = z.object({
  id: z.string(),
  author: z.string(),
  message: z.string(),
  nodeId: z.string().nullable(),
  createdAt_ms: z.number(),
  resolved: z.boolean(),
  // Spec 48.2e (threads, pins). All optional: older daemons send none of them.
  /** The thread a reply belongs to; null for a thread's first comment. */
  parentId: z.string().nullable().optional(),
  /** The thread's number as Figma shows it. */
  orderId: z.string().nullable().optional(),
  /** The Figma page the pin is on. */
  pageId: z.string().nullable().optional(),
  pageName: z.string().nullable().optional(),
  /** A pin at a point of the page (page coordinates). */
  x: z.number().nullable().optional(),
  y: z.number().nullable().optional(),
  /** A pin on a layer: its path in FigCraft's copy of the page (`[name, nth]` steps) + offset. */
  nodePath: z
    .array(z.tuple([z.string(), z.number()]))
    .nullable()
    .optional(),
  offsetX: z.number().nullable().optional(),
  offsetY: z.number().nullable().optional(),
});
export type FigcraftFigmaComment = z.infer<typeof FigcraftFigmaCommentSchema>;

export const FigcraftFigmaCommentsListRequestSchema = request(
  "figcraft.figma.comments.list.request",
  { path: z.string() },
);
export const FigcraftFigmaCommentsListResponseSchema = response(
  "figcraft.figma.comments.list.response",
  { comments: z.array(FigcraftFigmaCommentSchema) },
);

export const FigcraftFigmaCommentsAddRequestSchema = request(
  "figcraft.figma.comments.add.request",
  {
    path: z.string(),
    message: z.string(),
    nodeId: z.string().nullable().optional(),
    // Spec 48.2e: a reply (`parentId`), or a new thread pinned to a point of a page (`pageId`,
    // `x`, `y`) or to a layer of the open page (`nodePath` + `offsetX`/`offsetY`).
    parentId: z.string().nullable().optional(),
    pageId: z.string().nullable().optional(),
    x: z.number().nullable().optional(),
    y: z.number().nullable().optional(),
    nodePath: z
      .array(z.tuple([z.string(), z.number()]))
      .nullable()
      .optional(),
    offsetX: z.number().nullable().optional(),
    offsetY: z.number().nullable().optional(),
  },
);
export const FigcraftFigmaCommentsAddResponseSchema = response(
  "figcraft.figma.comments.add.response",
  { comment: FigcraftFigmaCommentSchema.nullable() },
);

/** Marks a thread resolved or open again (spec 48.2e), written to Figma with the web sign-in. */
export const FigcraftFigmaCommentsResolveRequestSchema = request(
  "figcraft.figma.comments.resolve.request",
  { path: z.string(), commentId: z.string(), resolved: z.boolean() },
);
export const FigcraftFigmaCommentsResolveResponseSchema = response(
  "figcraft.figma.comments.resolve.response",
  { comment: FigcraftFigmaCommentSchema.nullable() },
);

// ── presence (spec 48.2e) ───────────────────────────────────────────────

export const FigcraftFigmaViewerSchema = z.object({
  /** The viewer's sync session (one per tab they have open). */
  id: z.string(),
  name: z.string(),
  initials: z.string(),
  /** `#rrggbb`. */
  color: z.string(),
  pageId: z.string().nullable(),
  pageName: z.string().nullable(),
  /** Page coordinates. */
  cursor: z.object({ x: z.number(), y: z.number() }).nullable(),
  viewport: z
    .object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() })
    .nullable(),
  /** Their selected layers as paths in FigCraft's copy of their page (`[name, nth]` steps). */
  selectionPaths: z.array(z.array(z.tuple([z.string(), z.number()]))),
});
export type FigcraftFigmaViewer = z.infer<typeof FigcraftFigmaViewerSchema>;

export const FigcraftFigmaPresenceSchema = z.object({
  path: z.string(),
  /** `connecting` | `live` | `unavailable` | `sign_in_again`. */
  state: z.string(),
  viewers: z.array(FigcraftFigmaViewerSchema),
  error: z.string().nullable(),
  /** The file's Figma pages (id and name), for pinning a new comment on the open page. */
  pages: z.array(z.object({ id: z.string(), name: z.string() })).optional(),
});
export type FigcraftFigmaPresence = z.infer<typeof FigcraftFigmaPresenceSchema>;

/**
 * Keeps the file's presence coming while its editor is open: the app sends it again every 30 s
 * (a lease; the daemon stops listening 90 s after the last one) and `unwatch` when it closes.
 */
export const FigcraftFigmaPresenceWatchRequestSchema = request(
  "figcraft.figma.presence.watch.request",
  { path: z.string() },
);
export const FigcraftFigmaPresenceWatchResponseSchema = response(
  "figcraft.figma.presence.watch.response",
  { presence: FigcraftFigmaPresenceSchema.nullable() },
);
export const FigcraftFigmaPresenceUnwatchRequestSchema = request(
  "figcraft.figma.presence.unwatch.request",
  { path: z.string() },
);
export const FigcraftFigmaPresenceUnwatchResponseSchema = response(
  "figcraft.figma.presence.unwatch.response",
  {},
);

export const FigcraftWriteAccessSchema = z.object({
  /**
   * `not_set_up` | `preparing` (downloading the plugin's pinned Codex transport) |
   * `needs_sign_in` | `ready` | `unavailable` | `connecting` | `error`.
   */
  state: z.string(),
  /** Always `codex`: the plugin's own pinned Codex is the MCP transport (ADR-0086 §2b). */
  client: z.string().nullable(),
  host: z.string(),
  message: z.string().nullable(),
});
export type FigcraftWriteAccess = z.infer<typeof FigcraftWriteAccessSchema>;

export const FigcraftFigmaWriteAccessGetStatusRequestSchema = request(
  "figcraft.figma.write_access.get_status.request",
  {},
);
export const FigcraftFigmaWriteAccessGetStatusResponseSchema = response(
  "figcraft.figma.write_access.get_status.response",
  { access: FigcraftWriteAccessSchema.nullable() },
);

export const FigcraftFigmaWriteAccessBeginRequestSchema = request(
  "figcraft.figma.write_access.begin.request",
  {},
);
export const FigcraftFigmaWriteAccessBeginResponseSchema = response(
  "figcraft.figma.write_access.begin.response",
  {
    access: FigcraftWriteAccessSchema.nullable(),
    /** Figma sign-in URL to open in the host's browser; null when already signed in. */
    authorizationUrl: z.string().nullable(),
  },
);

// ── Live sync (unofficial, opt-in; spec 48.2b) ──────────────────────────

/**
 * Turns Live sync on or off for one account. Turning on requires `acceptRisk: true`, sent only
 * after the user pressed "I understand, turn on" in the risk dialog; turning off forgets the
 * sign-in.
 */
export const FigcraftFigmaLiveSetEnabledRequestSchema = request(
  "figcraft.figma.live.set_enabled.request",
  { accountId: z.string(), enabled: z.boolean(), acceptRisk: z.boolean().optional() },
);
export const FigcraftFigmaLiveSetEnabledResponseSchema = response(
  "figcraft.figma.live.set_enabled.response",
  { account: FigcraftFigmaAccountSchema.nullable() },
);

/**
 * The desktop "Sign in to Figma" window's result. Inbound only: the cookies and the multiplayer
 * URL go to the daemon's secret store and never come back on any response or push.
 * ADR-0089: without `accountId` (or null) the sign-in adds an account (the same Figma user signs
 * in again into its existing account). The first sign-in on a host needs `acceptRisk: true`,
 * sent after the risk dialog; without it the daemon answers `errorCode: "risk_not_accepted"`.
 */
export const FigcraftFigmaLiveSignInRequestSchema = request("figcraft.figma.live.sign_in.request", {
  accountId: z.string().nullable().optional(),
  acceptRisk: z.boolean().optional(),
  cookies: z.array(z.object({ name: z.string(), value: z.string() })),
  multiplayerUrl: z.string(),
  userAgent: z.string(),
});
export const FigcraftFigmaLiveSignInResponseSchema = response(
  "figcraft.figma.live.sign_in.response",
  { account: FigcraftFigmaAccountSchema.nullable() },
);

// ── pushes ──────────────────────────────────────────────────────────────

export const FigcraftStatusChangedSchema = z.object({
  type: z.literal("figcraft.status.changed"),
  payload: z.object({ status: FigcraftStatusSchema }),
});

/** A design file changed on disk (an agent, another app, or another session's Save). */
export const FigcraftFileChangedSchema = z.object({
  type: z.literal("figcraft.file.changed"),
  payload: z.object({ path: z.string(), mtime_ms: z.number().nullable() }),
});

export const FigcraftFigmaSaveProgressSchema = z.object({
  type: z.literal("figcraft.figma.save.progress"),
  payload: z.object({ path: z.string(), done: z.number(), total: z.number() }),
});

/** Opening a Figma file page by page (spec 48.2c): "Loading {{page}} ({{done}}/{{total}})…". */
export const FigcraftFigmaOpenProgressSchema = z.object({
  type: z.literal("figcraft.figma.open.progress"),
  /** `fileKey` is the request's value as sent (a key or a figma.com URL). */
  payload: z.object({
    fileKey: z.string(),
    page: z.string(),
    done: z.number(),
    total: z.number(),
    openId: z.string().optional(),
    /** `loading` (pages from Figma) | `converting` | `rendering` (previews). */
    phase: z.string().optional(),
    /** Since the import started (spec 48.2c). */
    elapsed_ms: z.number().optional(),
  }),
});

/** Who is viewing a watched Figma file (spec 48.2e), at most 20 a second, only on change. */
export const FigcraftFigmaPresencePushSchema = z.object({
  type: z.literal("figcraft.figma.presence"),
  payload: FigcraftFigmaPresenceSchema,
});

export const FigcraftFigmaAccountsChangedSchema = z.object({
  type: z.literal("figcraft.figma.accounts.changed"),
  payload: z.object({ accounts: z.array(FigcraftFigmaAccountSchema) }),
});

// ── unions ──────────────────────────────────────────────────────────────

export const FigcraftRequestSchemas = [
  FigcraftGetStatusRequestSchema,
  FigcraftInstallRetryRequestSchema,
  FigcraftFilesListRequestSchema,
  FigcraftFilesReadRequestSchema,
  FigcraftFilesWriteRequestSchema,
  FigcraftFilesCreateRequestSchema,
  FigcraftFilesImportRequestSchema,
  FigcraftFilesInspectRequestSchema,
  FigcraftRenderRequestSchema,
  FigcraftExportRequestSchema,
  FigcraftWebGetAssetRequestSchema,
  FigcraftFigmaAccountsListRequestSchema,
  FigcraftFigmaAccountsConnectRequestSchema,
  FigcraftFigmaAccountsRemoveRequestSchema,
  FigcraftFigmaTeamsAddRequestSchema,
  FigcraftFigmaBrowseRequestSchema,
  FigcraftFigmaOpenRequestSchema,
  FigcraftFigmaOpenCancelRequestSchema,
  FigcraftFigmaSaveRequestSchema,
  FigcraftFigmaCommentsListRequestSchema,
  FigcraftFigmaCommentsAddRequestSchema,
  FigcraftFigmaCommentsResolveRequestSchema,
  FigcraftFigmaPresenceWatchRequestSchema,
  FigcraftFigmaPresenceUnwatchRequestSchema,
  FigcraftFigmaWriteAccessGetStatusRequestSchema,
  FigcraftFigmaWriteAccessBeginRequestSchema,
  FigcraftFigmaLiveSetEnabledRequestSchema,
  FigcraftFigmaLiveSignInRequestSchema,
] as const;

export const FigcraftResponseSchemas = [
  FigcraftGetStatusResponseSchema,
  FigcraftInstallRetryResponseSchema,
  FigcraftFilesListResponseSchema,
  FigcraftFilesReadResponseSchema,
  FigcraftFilesWriteResponseSchema,
  FigcraftFilesCreateResponseSchema,
  FigcraftFilesImportResponseSchema,
  FigcraftFilesInspectResponseSchema,
  FigcraftRenderResponseSchema,
  FigcraftExportResponseSchema,
  FigcraftWebGetAssetResponseSchema,
  FigcraftFigmaAccountsListResponseSchema,
  FigcraftFigmaAccountsConnectResponseSchema,
  FigcraftFigmaAccountsRemoveResponseSchema,
  FigcraftFigmaTeamsAddResponseSchema,
  FigcraftFigmaBrowseResponseSchema,
  FigcraftFigmaOpenResponseSchema,
  FigcraftFigmaOpenCancelResponseSchema,
  FigcraftFigmaSaveResponseSchema,
  FigcraftFigmaCommentsListResponseSchema,
  FigcraftFigmaCommentsAddResponseSchema,
  FigcraftFigmaCommentsResolveResponseSchema,
  FigcraftFigmaPresenceWatchResponseSchema,
  FigcraftFigmaPresenceUnwatchResponseSchema,
  FigcraftFigmaWriteAccessGetStatusResponseSchema,
  FigcraftFigmaWriteAccessBeginResponseSchema,
  FigcraftFigmaLiveSetEnabledResponseSchema,
  FigcraftFigmaLiveSignInResponseSchema,
] as const;

export const FigcraftPushSchemas = [
  FigcraftStatusChangedSchema,
  FigcraftFileChangedSchema,
  FigcraftFigmaSaveProgressSchema,
  FigcraftFigmaOpenProgressSchema,
  FigcraftFigmaAccountsChangedSchema,
  FigcraftFigmaPresencePushSchema,
] as const;

export type FigcraftRequest = z.infer<(typeof FigcraftRequestSchemas)[number]>;
export type FigcraftResponse = z.infer<(typeof FigcraftResponseSchemas)[number]>;
export type FigcraftPush = z.infer<(typeof FigcraftPushSchemas)[number]>;

export const FIGCRAFT_REQUEST_TYPES = FigcraftRequestSchemas.map(
  (schema) => schema.shape.type.value,
) as readonly FigcraftRequest["type"][];

/** Requests that change host settings, accounts or Figma (`daemon.manage`). */
export const FIGCRAFT_MANAGE_REQUEST_TYPES = [
  "figcraft.install.retry.request",
  "figcraft.figma.accounts.connect.request",
  "figcraft.figma.accounts.remove.request",
  "figcraft.figma.teams.add.request",
  "figcraft.figma.save.request",
  "figcraft.figma.comments.add.request",
  "figcraft.figma.comments.resolve.request",
  "figcraft.figma.write_access.begin.request",
  "figcraft.figma.live.set_enabled.request",
  "figcraft.figma.live.sign_in.request",
] as const satisfies readonly FigcraftRequest["type"][];

/** Requests that write design files in a workspace (`workspace.write`). */
export const FIGCRAFT_WRITE_REQUEST_TYPES = [
  "figcraft.files.write.request",
  "figcraft.files.create.request",
  "figcraft.files.import.request",
  "figcraft.figma.open.request",
  "figcraft.figma.open.cancel.request",
] as const satisfies readonly FigcraftRequest["type"][];
