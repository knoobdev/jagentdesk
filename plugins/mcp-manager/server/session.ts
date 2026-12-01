import type { McpManagerRequest } from "@jagentdesk/protocol/mcp-manager/rpc-schemas";
import type { Logger } from "pino";
import type { SessionOutboundMessage } from "../../../packages/server/src/server/plugins/builtin/host-api.js";
import { McpManagerError, type McpManagerService } from "./service.js";

// One client session's `mcp_manager.*` RPCs and pushes (docs/mcp-manager.md § Protocol).

type Push = (message: SessionOutboundMessage) => void;

function errorCode(error: unknown): string {
  return error instanceof McpManagerError ? error.code : "error";
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export class McpManagerSession {
  private readonly unsubscribe: (() => void)[] = [];
  private stopped = false;

  constructor(
    private readonly service: McpManagerService,
    private readonly push: Push,
    private readonly logger: Logger,
  ) {}

  start(): void {
    this.unsubscribe.push(
      this.service.onChange(() => {
        if (this.stopped) return;
        this.push({ type: "mcp_manager.changed", payload: { servers: this.service.list() } });
      }),
      this.service.onAgentChange((agentId, ids) => {
        if (this.stopped) return;
        this.push({ type: "mcp_manager.agent.changed", payload: { agentId, ids } });
      }),
      this.service.onConnectFinished((event) => {
        if (this.stopped) return;
        this.push({ type: "mcp_manager.connect.finished", payload: event });
      }),
    );
  }

  stop(): void {
    this.stopped = true;
    for (const unsubscribe of this.unsubscribe.splice(0)) unsubscribe();
  }

  private respond(type: string, requestId: string, body: Record<string, unknown>): void {
    this.push({
      type,
      payload: { requestId, error: null, errorCode: null, ...body },
    } as SessionOutboundMessage);
  }

  private fail(
    type: string,
    requestId: string,
    error: unknown,
    empty: Record<string, unknown>,
  ): void {
    if (!(error instanceof McpManagerError))
      this.logger.warn(
        { err: this.service.secrets.redact(errorText(error)), type },
        "MCP Manager request failed",
      );
    this.push({
      type,
      payload: {
        requestId,
        error: this.service.secrets.redact(errorText(error)),
        errorCode: errorCode(error),
        ...empty,
      },
    } as SessionOutboundMessage);
  }

  async handle(message: McpManagerRequest): Promise<void> {
    const responseType = message.type.replace(/\.request$/u, ".response");
    try {
      const handler = HANDLERS[message.type] as (
        service: McpManagerService,
        message: McpManagerRequest,
      ) => Promise<Record<string, unknown>>;
      this.respond(responseType, message.requestId, await handler(this.service, message));
    } catch (error) {
      this.fail(responseType, message.requestId, error, EMPTY[responseType] ?? { server: null });
    }
  }
}

type Handlers = {
  [K in McpManagerRequest["type"]]: (
    service: McpManagerService,
    message: Extract<McpManagerRequest, { type: K }>,
  ) => Promise<Record<string, unknown>>;
};

const HANDLERS: Handlers = {
  "mcp_manager.servers.list.request": async (service) => ({ servers: service.list() }),
  "mcp_manager.servers.get.request": async (service, message) => ({
    server: service.detail(message.id),
  }),
  "mcp_manager.servers.logs.request": async (service, message) => ({
    lines: service.logs(message.id, message.limit),
  }),
  "mcp_manager.servers.update.request": async (service, message) => ({
    server:
      message.useWhen === undefined
        ? service.detail(message.id)
        : await service.updateUseWhen(message.id, message.useWhen),
  }),
  "mcp_manager.servers.restart.request": async (service, message) => ({
    server: await service.restart(message.id),
  }),
  "mcp_manager.servers.remove.request": async (service, message) => {
    await service.remove(message.id);
    return {};
  },
  "mcp_manager.servers.disconnect.request": async (service, message) => ({
    server: await service.disconnect(message.id),
  }),
  "mcp_manager.registry.search.request": async (service, message) => ({
    candidates: await service.candidates(message.query, message.limit),
  }),
  "mcp_manager.install.resolve.request": async (service, message) => {
    const plan = await service.resolve(message.input);
    // Installed once per host: the same source and version is offered as the installed server.
    const match = service.installedMatch(plan);
    if (match?.kind === "same")
      return { token: null, card: null, installed: service.summary(match.record) };
    const proposal = service.propose(plan);
    return { token: proposal.token, card: proposal.card };
  },
  "mcp_manager.install.confirm.request": async (service, message) => ({
    server: await service.confirm(message.token),
  }),
  "mcp_manager.install.cancel.request": async (service, message) => {
    service.cancelProposal(message.token);
    return {};
  },
  "mcp_manager.connect.start.request": async (service, message) => {
    const flow = await service.startConnect(message.id, message.redirect, message.agentId ?? null);
    return {
      flowId: flow.flowId,
      authorizeUrl: flow.authorizeUrl,
      redirectKind: flow.redirectKind,
      expiresAt_ms: flow.expiresAt_ms,
    };
  },
  "mcp_manager.connect.complete.request": async (service, message) => ({
    server: await service.completeConnect({
      state: message.state,
      code: message.code,
      error: message.error,
      errorDescription: message.errorDescription,
    }),
  }),
  "mcp_manager.connect.cancel.request": async (service, message) => {
    service.cancelConnect(message.flowId);
    return {};
  },
  "mcp_manager.connect.api_key.request": async (service, message) => ({
    server: await service.saveValues(message.id, message.values, message.agentId ?? null),
  }),
  "mcp_manager.agent.list.request": async (service, message) => ({
    ids: service.using(message.agentId),
  }),
  "mcp_manager.agent.use.request": async (service, message) => ({
    ids: await service.use(message.agentId, message.id),
  }),
  "mcp_manager.agent.stop_using.request": async (service, message) => ({
    ids: await service.stopUsing(message.agentId, message.id),
  }),
};

/** Error replies keep each response's required fields. */
const EMPTY: Record<string, Record<string, unknown>> = {
  "mcp_manager.servers.list.response": { servers: [] },
  "mcp_manager.servers.get.response": { server: null },
  "mcp_manager.servers.logs.response": { lines: [] },
  "mcp_manager.registry.search.response": { candidates: [] },
  "mcp_manager.install.resolve.response": { token: null, card: null },
  "mcp_manager.connect.start.response": {
    flowId: null,
    authorizeUrl: null,
    redirectKind: null,
    expiresAt_ms: null,
  },
  "mcp_manager.agent.list.response": { ids: [] },
  "mcp_manager.agent.use.response": { ids: [] },
  "mcp_manager.agent.stop_using.response": { ids: [] },
  "mcp_manager.servers.remove.response": {},
  "mcp_manager.install.cancel.response": {},
  "mcp_manager.connect.cancel.response": {},
};
