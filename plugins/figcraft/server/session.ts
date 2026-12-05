import type { Logger } from "pino";
import type { FigcraftRequest } from "@jagentdesk/protocol/figcraft/rpc-schemas";
import type {
  BuiltinDownloads,
  SessionOutboundMessage,
} from "../../../packages/server/src/server/plugins/builtin/host-api.js";
import { FigcraftCliError } from "./cli.js";
import type { PageProgress } from "./figma/page-loader.js";
import { cancelledError, FigmaError } from "./figma/rest.js";
import { FigcraftError, type FigcraftService } from "./service.js";

/** The page-tile render scale; the app's grid asks for the same, so the cache answers it. */
const PREVIEW_SCALE = 0.5;

// One client session's `figcraft.*` requests (spec 48.5; contract in docs/figcraft.md). Reading a
// design watches it for this session, so the editor learns "This file changed on disk." when an
// agent or another app writes it (spec 48.2).

type Push = (message: SessionOutboundMessage) => void;

const EMPTY: Record<string, Record<string, unknown>> = {
  "figcraft.get_status.request": { status: null },
  "figcraft.install.retry.request": { status: null },
  "figcraft.files.list.request": { files: [] },
  "figcraft.files.read.request": { name: "", bytesBase64: null, mtime_ms: null },
  "figcraft.files.write.request": { mtime_ms: null },
  "figcraft.files.create.request": { file: null },
  "figcraft.files.import.request": { file: null },
  "figcraft.files.inspect.request": { name: "", pages: [], mtime_ms: null },
  "figcraft.render.request": { pngBase64: null, empty: false, mtime_ms: null },
  "figcraft.export.request": { name: "", bytesBase64: null },
  "figcraft.web.get_asset.request": {
    name: "",
    version: "",
    offset: 0,
    size: 0,
    bytesBase64: null,
  },
  "figcraft.figma.accounts.list.request": { accounts: [] },
  "figcraft.figma.accounts.connect.request": {
    account: null,
    attemptId: null,
    authorizeUrl: null,
    redirectUri: null,
  },
  "figcraft.figma.accounts.remove.request": {},
  "figcraft.figma.teams.add.request": { account: null },
  "figcraft.figma.browse.request": { entries: [] },
  "figcraft.figma.open.request": { file: null, notes: [] },
  "figcraft.figma.open.cancel.request": { cancelled: false },
  "figcraft.figma.save.request": {
    outcome: "failed",
    batchesDone: 0,
    batchesTotal: 0,
    notSaved: [],
    fileUrl: null,
  },
  "figcraft.figma.comments.list.request": { comments: [] },
  "figcraft.figma.comments.add.request": { comment: null },
  "figcraft.figma.write_access.get_status.request": { access: null },
  "figcraft.figma.write_access.begin.request": { access: null, authorizationUrl: null },
  "figcraft.figma.live.set_enabled.request": { account: null },
  "figcraft.figma.live.sign_in.request": { account: null },
};

function errorPayload(error: unknown): { error: string; errorCode: string } {
  if (
    error instanceof FigcraftError ||
    error instanceof FigmaError ||
    error instanceof FigcraftCliError
  )
    return { error: error.message, errorCode: error.code };
  return {
    error: error instanceof Error ? error.message : String(error),
    errorCode: "figcraft_error",
  };
}

export class FigcraftSession {
  private readonly unsubscribers: (() => void)[] = [];
  private readonly watches = new Map<string, () => void>();
  private stopped = false;

  constructor(
    private readonly service: FigcraftService,
    private readonly push: Push,
    private readonly logger: Logger,
    /** The daemon's one-time download tokens (`/api/files/download`); absent in some tests. */
    private readonly downloads?: BuiltinDownloads,
  ) {}

  // The host keeps one contribution per session and calls stop() / start() again when the plugin
  // is turned off and on, so start() must re-open what stop() closed.
  start(): void {
    this.stopped = false;
    this.unsubscribers.push(
      this.service.onStatus((status) =>
        this.send({ type: "figcraft.status.changed", payload: { status } }),
      ),
      this.service.accounts.onChange(() =>
        this.send({
          type: "figcraft.figma.accounts.changed",
          payload: { accounts: this.service.accounts.list() },
        }),
      ),
    );
  }

  stop(): void {
    this.stopped = true;
    for (const unsubscribe of this.unsubscribers) unsubscribe();
    this.unsubscribers.length = 0;
    for (const unwatch of this.watches.values()) unwatch();
    this.watches.clear();
  }

  private send(message: SessionOutboundMessage): void {
    if (!this.stopped) this.push(message);
  }

  async handle(message: FigcraftRequest): Promise<void> {
    const responseType = message.type.replace(/\.request$/u, ".response");
    try {
      const payload = await this.dispatch(message);
      this.reply(responseType, {
        requestId: message.requestId,
        error: null,
        errorCode: null,
        ...payload,
      });
    } catch (error) {
      if (error instanceof HandledError) return;
      if (
        !(
          error instanceof FigcraftError ||
          error instanceof FigmaError ||
          error instanceof FigcraftCliError
        )
      )
        this.logger.warn({ err: error, type: message.type }, "FigCraft request failed");
      this.reply(responseType, {
        requestId: message.requestId,
        ...errorPayload(error),
        ...EMPTY[message.type],
      });
    }
  }

  private reply(type: string, payload: Record<string, unknown>): void {
    this.send({ type, payload } as unknown as SessionOutboundMessage);
  }

  private watch(file: string): void {
    if (this.watches.has(file)) return;
    this.watches.set(
      file,
      this.service.watch(file, (mtime) =>
        this.send({ type: "figcraft.file.changed", payload: { path: file, mtime_ms: mtime } }),
      ),
    );
  }

  private async writeAccess() {
    const status = await this.service.remote.status();
    return {
      state: status.state,
      client: status.client,
      host: this.service.hostName(),
      message:
        status.state === "unavailable"
          ? `Unavailable: ${status.message ?? ""}`.trim()
          : status.message,
    };
  }

  /**
   * Import from Figma (spec 48.2c): page by page, then figcraft-cli, then the preview renders the
   * grid will ask for (same scale as the app's tiles), each step pushed as progress. Cancel aborts
   * the Figma requests and rolls the import back.
   */
  private async openFigma(
    message: Extract<FigcraftRequest, { type: "figcraft.figma.open.request" }>,
  ) {
    const service = this.service;
    const account = service.accounts.get(message.accountId);
    const controller = new AbortController();
    const openId = message.openId ?? null;
    if (openId) service.figmaOpens.set(openId, controller);
    const started = Date.now();
    const progress = (step: PageProgress) =>
      this.send({
        type: "figcraft.figma.open.progress",
        payload: {
          fileKey: message.fileKey,
          ...(openId ? { openId } : {}),
          ...step,
          elapsed_ms: Date.now() - started,
        },
      });
    try {
      const opened = await service.figma.open({
        accountId: message.accountId,
        fileKey: message.fileKey,
        pageIds: message.pageIds,
        teamName: account.teams[0]?.name ?? null,
        onProgress: progress,
        signal: controller.signal,
        // Every page's preview from one figcraft-cli run, each tile cached as it is drawn.
        afterImport: async (working) => {
          progress({ phase: "rendering", page: "", done: 0, total: 0 });
          await Promise.race([
            service.renderAllPages(working, PREVIEW_SCALE, (page, done, total) =>
              progress({ phase: "rendering", page, done, total }),
            ),
            new Promise<never>((_, reject) =>
              controller.signal.addEventListener("abort", () => reject(cancelledError()), {
                once: true,
              }),
            ),
          ]);
          if (controller.signal.aborted) throw cancelledError();
        },
      });
      service.touched();
      const file =
        (await service.listFiles({})).find((entry) => entry.path === opened.path) ?? null;
      return {
        file,
        notes: opened.notes,
        notice: opened.notice,
        pageErrors: opened.pageErrors,
      };
    } finally {
      if (openId) service.figmaOpens.delete(openId);
    }
  }

  // oxlint-disable-next-line max-lines-per-function, complexity
  private async dispatch(message: FigcraftRequest): Promise<Record<string, unknown>> {
    const service = this.service;
    switch (message.type) {
      case "figcraft.get_status.request":
        return { status: service.status() };
      case "figcraft.install.retry.request":
        return { status: await service.retryInstall() };
      case "figcraft.files.list.request":
        return {
          files: await service.listFiles({
            workspaceId: message.workspaceId,
            query: message.query,
          }),
        };
      case "figcraft.files.read.request": {
        // `stream` (spec 48.2c): the bytes come from the daemon's HTTP download route, read
        // straight from disk, with a one-time token; the app picks the page itself.
        if (message.stream && this.downloads && !message.page) {
          const file = await service.describeForStream(message.path);
          this.watch(file.absolutePath);
          const { token } = this.downloads.issue({
            path: file.absolutePath,
            absolutePath: file.absolutePath,
            fileName: file.name,
            mimeType: "application/octet-stream",
            size: file.size,
          });
          return {
            name: file.name,
            bytesBase64: null,
            mtime_ms: file.mtime_ms,
            downloadToken: token,
            size: file.size,
          };
        }
        const read = await service.readFile(message.path, message.page);
        this.watch(await service.resolveDesignPath(message.path));
        return {
          name: read.name,
          bytesBase64: read.bytes.toString("base64"),
          mtime_ms: read.mtime_ms,
        };
      }
      case "figcraft.files.write.request":
        return service.writeFile({
          path: message.path,
          bytes: Buffer.from(message.bytesBase64, "base64"),
          expectedMtime_ms: message.expectedMtime_ms,
        });
      case "figcraft.files.create.request":
        return {
          file: await service.createFile({ name: message.name, workspaceId: message.workspaceId }),
        };
      case "figcraft.files.import.request":
        return {
          file: await service.importFile({
            name: message.name,
            bytes: Buffer.from(message.bytesBase64, "base64"),
            workspaceId: message.workspaceId,
          }),
        };
      case "figcraft.files.inspect.request":
        return service.inspect(message.path);
      case "figcraft.render.request": {
        const rendered = await service.render({
          path: message.path,
          page: message.page,
          scale: message.scale,
        });
        return {
          pngBase64: rendered.empty ? null : rendered.png.toString("base64"),
          empty: rendered.empty,
          mtime_ms: rendered.mtime_ms,
        };
      }
      case "figcraft.export.request": {
        const exported = await service.export(message.path, message.format);
        return { name: exported.name, bytesBase64: exported.bytes.toString("base64") };
      }
      case "figcraft.web.get_asset.request": {
        const asset = await service.webAsset(message);
        return {
          name: asset.name,
          version: asset.version,
          offset: asset.offset,
          size: asset.size,
          bytesBase64: asset.bytes.toString("base64"),
        };
      }
      case "figcraft.figma.accounts.list.request":
        return { accounts: service.accounts.list() };
      case "figcraft.figma.accounts.connect.request":
        return this.connect(message);
      case "figcraft.figma.accounts.remove.request":
        await service.accounts.remove(message.accountId);
        return {};
      case "figcraft.figma.teams.add.request":
        await service.figma.addTeam(message.accountId, message.team);
        return { account: service.accounts.get(message.accountId) };
      case "figcraft.figma.browse.request":
        return { entries: await service.figma.browse(message) };
      case "figcraft.figma.open.request":
        return this.openFigma(message);
      case "figcraft.figma.open.cancel.request": {
        const controller = service.figmaOpens.get(message.openId);
        controller?.abort();
        return { cancelled: Boolean(controller) };
      }
      case "figcraft.figma.save.request": {
        const file = await service.resolveDesignPath(message.path);
        const saved = await service.figma.save(file, {
          force: message.force === true,
          onProgress: (done, total) =>
            this.send({
              type: "figcraft.figma.save.progress",
              payload: { path: message.path, done, total },
            }),
        });
        if (saved.error) {
          this.reply(message.type.replace(/\.request$/u, ".response"), {
            requestId: message.requestId,
            error: saved.error,
            errorCode: saved.outcome,
            outcome: saved.outcome,
            batchesDone: saved.batchesDone,
            batchesTotal: saved.batchesTotal,
            notSaved: saved.notSaved,
            fileUrl: saved.fileUrl,
            notice: saved.notice ?? null,
          });
          throw new HandledError();
        }
        return {
          outcome: saved.outcome,
          batchesDone: saved.batchesDone,
          batchesTotal: saved.batchesTotal,
          notSaved: saved.notSaved,
          fileUrl: saved.fileUrl,
          notice: saved.notice ?? null,
        };
      }
      case "figcraft.figma.comments.list.request":
        return {
          comments: await service.figma.comments(await service.resolveDesignPath(message.path)),
        };
      case "figcraft.figma.comments.add.request":
        return {
          comment: await service.figma.addComment(
            await service.resolveDesignPath(message.path),
            message.message,
            message.nodeId,
          ),
        };
      case "figcraft.figma.write_access.get_status.request":
        return { access: await this.writeAccess() };
      case "figcraft.figma.live.set_enabled.request":
        await service.live.setEnabled(
          message.accountId,
          message.enabled,
          message.acceptRisk === true,
        );
        return { account: service.accounts.get(message.accountId) };
      case "figcraft.figma.live.sign_in.request":
        await service.live.signIn(message.accountId, {
          cookies: message.cookies,
          multiplayerUrl: message.multiplayerUrl,
          userAgent: message.userAgent,
        });
        return { account: service.accounts.get(message.accountId) };
      case "figcraft.figma.write_access.begin.request": {
        const begun = await service.remote.begin();
        return { access: await this.writeAccess(), authorizationUrl: begun.authorizationUrl };
      }
    }
  }

  private async connect(
    message: Extract<FigcraftRequest, { type: "figcraft.figma.accounts.connect.request" }>,
  ) {
    const accounts = this.service.accounts;
    const none = { account: null, attemptId: null, authorizeUrl: null, redirectUri: null };
    switch (message.method) {
      case "token":
        return { ...none, account: await accounts.connectToken(message.token ?? "") };
      case "oauth_begin": {
        const begun = accounts.beginOAuth({
          clientId: message.clientId ?? "",
          clientSecret: message.clientSecret ?? "",
        });
        return { ...none, ...begun };
      }
      case "oauth_complete":
        return {
          ...none,
          account: await accounts.completeOAuth({
            attemptId: message.attemptId ?? "",
            code: message.code,
            state: message.state,
            pastedUrl: message.pastedUrl,
          }),
        };
      default:
        throw new FigcraftError("invalid_input", `Unknown connect method ${message.method}.`);
    }
  }
}

/** The response was already sent (Save to Figma's outcome carries its own fields). */
class HandledError extends Error {}
