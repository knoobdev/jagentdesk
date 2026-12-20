import type pino from "pino";
import type { ProviderAvailability } from "../../agent/agent-manager.js";
import type { SessionInboundMessage, SessionOutboundMessage } from "../../messages.js";
import type { DaemonClientsSnapshot } from "@jagentdesk/protocol/daemon-clients";
import type { SessionDelivery } from "../owned-subscriptions/index.js";
import { getPidLockInfo } from "../../pid-lock.js";
import { readUnconfirmedTerminalCleanup } from "../../../terminal/terminal-worker-reaper.js";
import { generateLocalPairingOffer } from "../../pairing-offer.js";
import {
  collectDaemonDiagnostics,
  type DaemonWebSocketRuntimeDiagnosticSnapshot,
} from "./diagnostics.js";
import { DaemonSelfUpdateSessionController } from "./daemon-self-update-session-controller.js";
import type { ManagedAgent } from "../../agent/agent-manager.js";
import type { PersistedProjectRecord, PersistedWorkspaceRecord } from "../../workspace-registry.js";
import type { HubRelationshipManagement } from "../../hub/relationship-controller.js";
import type { PairedDeviceStore } from "../../pairing/paired-devices.js";
import type { PairingCodeManager } from "../../pairing/pairing-code.js";
import type { TailscaleHostStatus } from "@jagentdesk/protocol/host-tsnet";
import {
  DaemonPasswordError,
  type DaemonPasswordStatus,
} from "../../auth/daemon-password-store.js";

const PROVIDER_AVAILABILITY_CACHE_TTL_MS = 5_000;

export interface DaemonRuntimeConfig {
  listen: string | null;
  worktreesRoot?: string;
  appBaseUrl?: string;
  desktopManaged?: boolean;
  /** Expo push endpoint override (default exp.host); tests capture push requests with it. */
  expoPushUrl?: string;
  getTailnetAddress(): { host: string; port: number; useTls?: boolean } | null;
  /** Live relay runtime state (spec 35.3); read per request so a toggle applies at once. */
  getRelayConfig?(): { enabled: boolean; endpoint: string; useTls: boolean } | null;
  /** The host's embedded Tailscale node (spec 15.12); null before the listener exists. */
  getTailscaleControl?(): TailscaleHostControl | null;
}

/** What Settings → Host → Tailscale drives on the daemon (`host.tsnet.*`, spec 07.8.7). */
export interface TailscaleHostControl {
  getStatus(): TailscaleHostStatus;
  login(): Promise<TailscaleHostStatus>;
  logout(): Promise<TailscaleHostStatus>;
  /** The host page's "Enable Tailscale" switch (15.12): off stops the node, keeps the login. */
  setEnabled(enabled: boolean): Promise<TailscaleHostStatus>;
}

export interface DaemonSessionHost {
  emit(msg: SessionOutboundMessage): void;
  emitLifecycleIntent(intent: {
    type: "restart";
    clientId: string;
    requestId: string;
    reason: string;
    keepTerminals: boolean;
  }): void;
}

export interface DaemonSessionOptions {
  host: DaemonSessionHost;
  clientId: string;
  jagentdeskHome: string;
  serverId: string | undefined;
  daemonVersion: string | undefined;
  daemonRuntimeConfig: DaemonRuntimeConfig | undefined;
  listAgents: () => ManagedAgent[];
  listProjects: () => Promise<PersistedProjectRecord[]>;
  listWorkspaces: () => Promise<PersistedWorkspaceRecord[]>;
  listProviderAvailability: () => Promise<ProviderAvailability[]>;
  /** Why this host's terminals cannot be served (held by a newer JAgentDesk's worker), if so. */
  getTerminalsUnavailable?: () => string | null;
  getWebSocketRuntimeMetrics?: () => DaemonWebSocketRuntimeDiagnosticSnapshot | null;
  logger: pino.Logger;
  hubRelationships?: HubRelationshipManagement;
  /** Paired-device store for the `pairing.device.*` RPC surface. */
  pairedDevices?: PairedDeviceStore;
  /** The daemon's own public key, used to verify pairing registrations. */
  daemonPublicKeyB64?: string;
  pairingCodeManager?: PairingCodeManager;
  /** Declines a pending unauthenticated tailnet pairing request. */
  cancelPendingPairingRequest?: (input: {
    requestId: string;
    reason: string;
  }) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  /** Spec 05.5: closes every live socket of a revoked device on all transports. */
  closeConnectionsForDevice?: (deviceId: string) => number;
  /** Paired devices with an open socket, for the device list's "Connected" chip. */
  listConnectedDeviceIds?: () => ReadonlySet<string>;
  /** ADR-0087 "Connected clients": the host's live and retained sessions. */
  listConnectedClients?: (options?: { includeInternal?: boolean }) => DaemonClientsSnapshot;
  observeConnectedClients?: (listener: () => void) => () => void;
  getPasswordStatus?: () => DaemonPasswordStatus;
  setDaemonPassword?: (input: {
    password: string | null;
    currentPassword?: string;
  }) => Promise<{ passwordConfigured: boolean; disconnectedSessionCount: number }>;
}

/** Where a `host.tsnet.*` request came from. */
export interface TsnetRequestChannel {
  /**
   * The request's socket is on this machine (unix socket, named pipe, loopback TCP, or the
   * desktop's direct dial of the loopback tailnet ingress), not a tailnet peer or the relay.
   * Login, logout and the switch run only then (07.8.7).
   */
  local: boolean;
}

/**
 * A client's read surface for the daemon process itself: its runtime status
 * (pid-lock start time, listen address, tailnet config, provider availability) and
 * a fresh local pairing offer for connecting a new client. Owns the `daemon.*`
 * RPCs. Reaches no state beyond the never-mutated runtime values injected at
 * construction and the outbound channel.
 */
export class DaemonSession {
  private readonly host: DaemonSessionHost;
  private readonly clientId: string;
  private readonly jagentdeskHome: string;
  private readonly serverId: string | undefined;
  private readonly daemonVersion: string | undefined;
  private readonly daemonRuntimeConfig: DaemonRuntimeConfig | undefined;
  private readonly listAgents: () => ManagedAgent[];
  private readonly listProjects: () => Promise<PersistedProjectRecord[]>;
  private readonly listWorkspaces: () => Promise<PersistedWorkspaceRecord[]>;
  private readonly listProviderAvailability: () => Promise<ProviderAvailability[]>;
  private providerAvailabilityCache: {
    providers: ProviderAvailability[];
    expiresAt: number;
  } | null = null;
  private providerAvailabilityRefresh: Promise<ProviderAvailability[]> | null = null;
  private readonly getTerminalsUnavailable: () => string | null;
  private readonly getWebSocketRuntimeMetrics: () => DaemonWebSocketRuntimeDiagnosticSnapshot | null;
  private readonly logger: pino.Logger;
  private readonly selfUpdate: DaemonSelfUpdateSessionController;
  private readonly hubRelationships: HubRelationshipManagement | null;
  private readonly pairedDevices: PairedDeviceStore | null;
  private readonly daemonPublicKeyB64: string | null;
  private readonly pairingCodeManager: PairingCodeManager | null;
  private readonly cancelPendingPairingRequest:
    | ((input: {
        requestId: string;
        reason: string;
      }) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string })
    | null;
  private readonly closeConnectionsForDevice: ((deviceId: string) => number) | null;
  private readonly listConnectedDeviceIds: (() => ReadonlySet<string>) | null;
  private readonly listConnectedClients: DaemonSessionOptions["listConnectedClients"];
  private readonly observeConnectedClients: DaemonSessionOptions["observeConnectedClients"];
  private readonly getPasswordStatus: DaemonSessionOptions["getPasswordStatus"];
  private readonly setDaemonPassword: DaemonSessionOptions["setDaemonPassword"];

  constructor(options: DaemonSessionOptions) {
    this.host = options.host;
    this.clientId = options.clientId;
    this.jagentdeskHome = options.jagentdeskHome;
    this.serverId = options.serverId;
    this.daemonVersion = options.daemonVersion;
    this.daemonRuntimeConfig = options.daemonRuntimeConfig;
    this.listAgents = options.listAgents;
    this.listProjects = options.listProjects;
    this.listWorkspaces = options.listWorkspaces;
    this.listProviderAvailability = options.listProviderAvailability;
    this.getTerminalsUnavailable = options.getTerminalsUnavailable ?? (() => null);
    this.getWebSocketRuntimeMetrics = options.getWebSocketRuntimeMetrics ?? (() => null);
    this.logger = options.logger;
    this.hubRelationships = options.hubRelationships ?? null;
    this.pairedDevices = options.pairedDevices ?? null;
    this.daemonPublicKeyB64 = options.daemonPublicKeyB64 ?? null;
    this.pairingCodeManager = options.pairingCodeManager ?? null;
    this.cancelPendingPairingRequest = options.cancelPendingPairingRequest ?? null;
    this.closeConnectionsForDevice = options.closeConnectionsForDevice ?? null;
    this.listConnectedDeviceIds = options.listConnectedDeviceIds ?? null;
    this.listConnectedClients = options.listConnectedClients;
    this.observeConnectedClients = options.observeConnectedClients;
    this.getPasswordStatus = options.getPasswordStatus;
    this.setDaemonPassword = options.setDaemonPassword;
    this.selfUpdate = new DaemonSelfUpdateSessionController({
      clientId: this.clientId,
      daemonVersion: this.daemonVersion ?? null,
      desktopManaged: this.daemonRuntimeConfig?.desktopManaged === true,
      emit: (msg) => this.host.emit(msg),
      emitLifecycleIntent: (intent) => this.host.emitLifecycleIntent(intent),
      sessionLogger: this.logger,
    });
  }

  private async getCachedProviderAvailability(): Promise<ProviderAvailability[]> {
    const now = Date.now();
    if (this.providerAvailabilityCache && this.providerAvailabilityCache.expiresAt > now) {
      return this.providerAvailabilityCache.providers;
    }
    if (this.providerAvailabilityRefresh) {
      return this.providerAvailabilityRefresh;
    }

    const refresh = this.listProviderAvailability()
      .then((providers) => {
        this.providerAvailabilityCache = {
          providers,
          expiresAt: Date.now() + PROVIDER_AVAILABILITY_CACHE_TTL_MS,
        };
        return providers;
      })
      .finally(() => {
        this.providerAvailabilityRefresh = null;
      });
    this.providerAvailabilityRefresh = refresh;
    return refresh;
  }

  async handleHubRelationshipRequest(
    msg: Extract<
      SessionInboundMessage,
      {
        type:
          | "hub.management.daemon.connect.request"
          | "hub.management.daemon.get_status.request"
          | "hub.management.daemon.disconnect.request"
          | "hub.management.daemon.permissions.update.request";
      }
    >,
  ): Promise<void> {
    try {
      if (!this.hubRelationships) throw new Error("Hub relationship management is unavailable");
      if (msg.type === "hub.management.daemon.connect.request") {
        const status = await this.hubRelationships.connect({
          hubUrl: msg.hubUrl,
          token: msg.token,
          permissions: msg.permissions,
        });
        this.host.emit({
          type: "hub.management.daemon.connect.response",
          payload: { requestId: msg.requestId, status },
        });
        return;
      }
      if (msg.type === "hub.management.daemon.permissions.update.request") {
        const status = await this.hubRelationships.updatePermissions({
          grant: msg.grant,
          revoke: msg.revoke,
        });
        this.host.emit({
          type: "hub.management.daemon.permissions.update.response",
          payload: { requestId: msg.requestId, status },
        });
        return;
      }
      if (msg.type === "hub.management.daemon.disconnect.request") {
        const result = await this.hubRelationships.disconnect({ force: msg.force ?? false });
        this.host.emit({
          type: "hub.management.daemon.disconnect.response",
          payload: { requestId: msg.requestId, ...result },
        });
        return;
      }
      this.host.emit({
        type: "hub.management.daemon.get_status.response",
        payload: { requestId: msg.requestId, status: this.hubRelationships.status() },
      });
    } catch (error) {
      this.logger.error({ err: error }, "Failed to handle Hub relationship request");
      this.host.emit({
        type: "rpc_error",
        payload: {
          requestId: msg.requestId,
          requestType: msg.type,
          error: error instanceof Error ? error.message : String(error),
          code: "handler_error",
        },
      });
    }
  }

  async handleGetStatusRequest(
    msg: Extract<SessionInboundMessage, { type: "daemon.get_status.request" }>,
  ): Promise<void> {
    // Read outside the degraded-status fallback below: a status that cannot say whether
    // terminal cleanup finished must fail the request, not report that nothing is left.
    const terminalCleanupUnconfirmed = (
      await readUnconfirmedTerminalCleanup(this.jagentdeskHome)
    ).map(({ pid, role, reason, detail }) => ({ pid, role, reason, detail }));
    const terminalsUnavailable = this.getTerminalsUnavailable();
    const passwordStatus = this.getPasswordStatus?.();
    const passwordFields = passwordStatus
      ? {
          passwordConfigured: passwordStatus.configured,
          passwordManagedByEnv: passwordStatus.managedByEnv,
        }
      : {};
    try {
      const pidInfo = await getPidLockInfo(this.jagentdeskHome);
      const providers = (await this.getCachedProviderAvailability()).map((p) => ({
        provider: p.provider,
        available: p.available,
        error: p.error ?? null,
      }));
      this.host.emit({
        type: "daemon.get_status.response",
        payload: {
          requestId: msg.requestId,
          serverId: this.serverId ?? "",
          version: this.daemonVersion ?? null,
          pid: process.pid,
          nodePath: process.execPath,
          startedAt: pidInfo?.startedAt ?? null,
          listen: this.daemonRuntimeConfig?.listen ?? null,
          tailnet: this.daemonRuntimeConfig?.getTailnetAddress() ?? null,
          providers,
          terminalCleanupUnconfirmed,
          ...passwordFields,
          ...(terminalsUnavailable ? { terminalsUnavailable } : {}),
        },
      });
    } catch (error) {
      this.logger.error({ err: error }, "Failed to handle daemon status request");
      this.host.emit({
        type: "daemon.get_status.response",
        payload: {
          requestId: msg.requestId,
          serverId: this.serverId ?? "",
          version: this.daemonVersion ?? null,
          pid: process.pid,
          nodePath: process.execPath,
          startedAt: null,
          listen: null,
          tailnet: null,
          providers: [],
          terminalCleanupUnconfirmed,
          ...passwordFields,
          ...(terminalsUnavailable ? { terminalsUnavailable } : {}),
        },
      });
    }
  }

  async handleListClientsRequest(
    msg: Extract<SessionInboundMessage, { type: "daemon.clients.list.request" }>,
    delivery: SessionDelivery,
  ): Promise<void> {
    const readSnapshot = (): DaemonClientsSnapshot =>
      this.listConnectedClients?.({ includeInternal: msg.includeInternal === true }) ?? {
        sessions: [],
      };
    if (!msg.observe || !this.observeConnectedClients) {
      const snapshot = readSnapshot();
      this.host.emit({
        type: "daemon.clients.list.response",
        payload: { requestId: msg.requestId, sessions: snapshot.sessions },
      });
      return;
    }
    let stop = () => {};
    const owner = delivery.begin("daemon-clients", undefined, () => stop());
    try {
      stop = this.observeConnectedClients(() => {
        const snapshot = readSnapshot();
        owner.emit({
          type: "daemon.clients.changed",
          payload: { subscriptionId: owner.id, sessions: snapshot.sessions },
        });
      });
      const snapshot = readSnapshot();
      this.host.emit({
        type: "daemon.clients.list.response",
        payload: {
          requestId: msg.requestId,
          subscriptionId: owner.id,
          sessions: snapshot.sessions,
        },
      });
    } catch (error) {
      await owner.release();
      throw error;
    }
  }

  async handleSetPasswordRequest(
    msg: Extract<SessionInboundMessage, { type: "daemon.auth.password.set.request" }>,
  ): Promise<void> {
    try {
      if (!this.setDaemonPassword) {
        throw new Error("Daemon password management is unavailable");
      }
      const result = await this.setDaemonPassword({
        password: msg.password,
        currentPassword: msg.currentPassword,
      });
      this.host.emit({
        type: "daemon.auth.password.set.response",
        payload: {
          requestId: msg.requestId,
          passwordConfigured: result.passwordConfigured,
          disconnectedSessionCount: result.disconnectedSessionCount,
        },
      });
    } catch (error) {
      if (error instanceof DaemonPasswordError) {
        this.host.emit({
          type: "rpc_error",
          payload: {
            requestId: msg.requestId,
            requestType: msg.type,
            error: error.message,
            code: error.code,
          },
        });
        return;
      }
      // Never log msg or password fields on failure.
      this.logger.error(
        { errorName: error instanceof Error ? error.name : "Error" },
        "Failed to update daemon password",
      );
      this.host.emit({
        type: "rpc_error",
        payload: {
          requestId: msg.requestId,
          requestType: msg.type,
          error: error instanceof Error ? error.message : String(error),
          code: "handler_error",
        },
      });
    }
  }

  async handleTsnetRequest(
    msg: Extract<
      SessionInboundMessage,
      {
        type:
          | "host.tsnet.get_status.request"
          | "host.tsnet.login.request"
          | "host.tsnet.logout.request"
          | "host.tsnet.set_enabled.request";
      }
    >,
    channel: TsnetRequestChannel,
  ): Promise<void> {
    const control = this.daemonRuntimeConfig?.getTailscaleControl?.() ?? null;
    const fail = (code: string, error: string) =>
      this.host.emit({
        type: "rpc_error",
        payload: { requestId: msg.requestId, requestType: msg.type, error, code },
      });
    if (!control) {
      fail("tsnet_unavailable", "This daemon has no Tailscale listener.");
      return;
    }
    if (msg.type === "host.tsnet.get_status.request") {
      this.host.emit({
        type: "host.tsnet.get_status.response",
        payload: { requestId: msg.requestId, tailscale: control.getStatus() },
      });
      return;
    }
    // Signing a host out from another device cuts the way back to it; signing it in moves its
    // node into a tailnet. Both belong to whoever sits at the machine (07.8.7).
    if (!channel.local) {
      fail("local_channel_required", "Sign in and sign out of Tailscale on the host itself.");
      return;
    }
    try {
      if (msg.type === "host.tsnet.login.request") {
        const tailscale = await control.login();
        this.host.emit({
          type: "host.tsnet.login.response",
          payload: { requestId: msg.requestId, tailscale },
        });
        return;
      }
      if (msg.type === "host.tsnet.set_enabled.request") {
        const tailscale = await control.setEnabled(msg.enabled);
        this.host.emit({
          type: "host.tsnet.set_enabled.response",
          payload: { requestId: msg.requestId, tailscale },
        });
        return;
      }
      const tailscale = await control.logout();
      this.host.emit({
        type: "host.tsnet.logout.response",
        payload: { requestId: msg.requestId, tailscale },
      });
    } catch (error) {
      this.logger.error({ err: error, requestType: msg.type }, "Tailscale host request failed");
      const code =
        error && typeof error === "object" && "code" in error && typeof error.code === "string"
          ? error.code
          : "tsnet_failed";
      fail(code, error instanceof Error ? error.message : String(error));
    }
  }

  async handleGetPairingOfferRequest(
    msg: Extract<SessionInboundMessage, { type: "daemon.get_pairing_offer.request" }>,
  ): Promise<void> {
    try {
      const tailnetAddress = this.daemonRuntimeConfig?.getTailnetAddress() ?? null;
      const relayConfig = this.daemonRuntimeConfig?.getRelayConfig?.() ?? null;
      const pairing = await generateLocalPairingOffer({
        jagentdeskHome: this.jagentdeskHome,
        tailnetAddress: tailnetAddress ? `${tailnetAddress.host}:${tailnetAddress.port}` : null,
        useTls: tailnetAddress?.useTls,
        relayEnabled: relayConfig?.enabled === true,
        relayEndpoint: relayConfig?.endpoint ?? null,
        relayUseTls: relayConfig?.useTls,
        appBaseUrl: this.daemonRuntimeConfig?.appBaseUrl,
        includeQr: true,
        logger: this.logger,
        pairingCodeManager: this.pairingCodeManager ?? undefined,
        forceNewPairingCode: msg.forceRefresh === true,
      });
      this.host.emit({
        type: "daemon.get_pairing_offer.response",
        payload: {
          requestId: msg.requestId,
          url: pairing.url ?? "",
          qr: pairing.qr ?? null,
          tailnetEnabled: pairing.tailnetEnabled,
          relayEnabled: pairing.relayEnabled,
          ...(pairing.pairingCode ? { pairingCode: pairing.pairingCode } : {}),
          ...(pairing.pairingCodeExpiresAtMs
            ? { pairingCodeExpiresAtMs: pairing.pairingCodeExpiresAtMs }
            : {}),
        },
      });
    } catch (error) {
      this.logger.error({ err: error }, "Failed to handle daemon pairing offer request");
      this.host.emit({
        type: "rpc_error",
        payload: {
          requestId: msg.requestId,
          requestType: "daemon.get_pairing_offer.request",
          error: error instanceof Error ? error.message : String(error),
        },
      });
    }
  }

  async handleDiagnosticsRequest(
    msg: Extract<SessionInboundMessage, { type: "diagnostics.request" }>,
  ): Promise<void> {
    try {
      const diagnostic = await collectDaemonDiagnostics({
        jagentdeskHome: this.jagentdeskHome,
        serverId: this.serverId,
        daemonVersion: this.daemonVersion,
        daemonRuntimeConfig: this.daemonRuntimeConfig,
        listAgents: this.listAgents,
        listProjects: this.listProjects,
        listWorkspaces: this.listWorkspaces,
        listProviderAvailability: this.listProviderAvailability,
        getWebSocketRuntimeMetrics: this.getWebSocketRuntimeMetrics,
        logger: this.logger,
      });
      this.host.emit({
        type: "diagnostics.response",
        payload: {
          requestId: msg.requestId,
          diagnostic,
        },
      });
    } catch (error) {
      this.logger.error({ err: error }, "Failed to handle diagnostics request");
      this.host.emit({
        type: "diagnostics.response",
        payload: {
          requestId: msg.requestId,
          diagnostic: `JAgentDesk diagnostics\n  Error: ${
            error instanceof Error ? error.message : String(error)
          }`,
        },
      });
    }
  }

  async handleUpdateRequest(
    msg: Extract<SessionInboundMessage, { type: "daemon.update.request" }>,
  ): Promise<void> {
    await this.selfUpdate.dispatch(msg);
  }

  async handlePairingRegisterRequest(
    msg: Extract<SessionInboundMessage, { type: "pairing.device.register.request" }>,
  ): Promise<void> {
    if (!this.pairedDevices || !this.daemonPublicKeyB64) {
      this.host.emit({
        type: "pairing.device.register.response",
        payload: {
          requestId: msg.requestId,
          ok: false,
          error: "Pairing is not configured on the daemon",
        },
      });
      return;
    }
    if (msg.daemonPublicKeyB64 !== this.daemonPublicKeyB64) {
      this.host.emit({
        type: "pairing.device.register.response",
        payload: {
          requestId: msg.requestId,
          ok: false,
          error: "daemon public key mismatch",
        },
      });
      return;
    }
    if (
      this.pairingCodeManager &&
      (!msg.pairingCode || !this.pairingCodeManager.verify(msg.pairingCode))
    ) {
      this.host.emit({
        type: "pairing.device.register.response",
        payload: {
          requestId: msg.requestId,
          ok: false,
          error: "Invalid or expired 6-digit pairing code",
        },
      });
      return;
    }
    try {
      // COMPAT(legacyDeviceRegister): added in v0.9.59, remove after 2027-05-25.
      const device = this.pairedDevices.getByPublicKey(msg.devicePublicKeyB64);
      if (!device)
        throw new Error(
          "New devices require SAS pairing. Generate a new pairing link on the host.",
        );
      this.logger.info(
        { clientId: this.clientId, deviceId: device.deviceId, requestId: msg.requestId },
        "Reused paired device registration",
      );
      this.host.emit({
        type: "pairing.device.register.response",
        payload: { requestId: msg.requestId, ok: true, deviceId: device.deviceId },
      });
    } catch (error) {
      this.logger.warn(
        { err: error, requestId: msg.requestId },
        "Failed to register paired device",
      );
      this.host.emit({
        type: "pairing.device.register.response",
        payload: {
          requestId: msg.requestId,
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        },
      });
    }
  }

  async handlePairingRevokeRequest(
    msg: Extract<SessionInboundMessage, { type: "pairing.device.revoke.request" }>,
  ): Promise<void> {
    if (!this.pairedDevices) {
      this.host.emit({
        type: "pairing.device.revoke.response",
        payload: {
          requestId: msg.requestId,
          ok: false,
          error: "Pairing is not configured on the daemon",
        },
      });
      return;
    }
    const revoked = this.pairedDevices.revokeById(msg.deviceId);
    // Spec 05.5: revocation closes the device's live sockets on every transport,
    // tailnet and relay alike (spec 35.5), within the revoke acceptance window.
    const closedSockets = revoked ? (this.closeConnectionsForDevice?.(msg.deviceId) ?? 0) : 0;
    this.logger.info(
      {
        clientId: this.clientId,
        deviceId: msg.deviceId,
        revoked,
        closedSockets,
        requestId: msg.requestId,
      },
      "Revoked paired device",
    );
    this.host.emit({
      type: "pairing.device.revoke.response",
      payload: {
        requestId: msg.requestId,
        ok: revoked,
        ...(revoked ? {} : { error: "device not found" }),
      },
    });
  }

  async handlePairingCancelRequest(
    msg: Extract<SessionInboundMessage, { type: "pairing.device.cancel.request" }>,
  ): Promise<void> {
    const reason = msg.reason ?? "Pairing request declined by desktop";
    const result = this.cancelPendingPairingRequest
      ? await this.cancelPendingPairingRequest({ requestId: msg.targetRequestId, reason })
      : { ok: false, error: "Pending pairing cancellation is unavailable" };
    this.host.emit({
      type: "pairing.device.cancel.response",
      payload: {
        requestId: msg.requestId,
        targetRequestId: msg.targetRequestId,
        ok: result.ok,
        ...(result.error ? { error: result.error } : {}),
      },
    });
  }

  async handlePairingListRequest(
    msg: Extract<SessionInboundMessage, { type: "pairing.device.list.request" }>,
  ): Promise<void> {
    if (!this.pairedDevices) {
      this.host.emit({
        type: "pairing.device.list.response",
        payload: { requestId: msg.requestId, devices: [] },
      });
      return;
    }
    const connected = this.listConnectedDeviceIds?.() ?? null;
    this.host.emit({
      type: "pairing.device.list.response",
      payload: {
        requestId: msg.requestId,
        devices: this.pairedDevices
          .list()
          .map((device) =>
            connected
              ? Object.assign({}, device, { connected: connected.has(device.deviceId) })
              : device,
          ),
      },
    });
  }
}
