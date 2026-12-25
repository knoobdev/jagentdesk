import {
  ProviderRefreshSchedule,
  systemProviderRefreshTimers,
  type ProviderRefreshTimers,
} from "./provider-refresh-schedule.js";
import { type ProviderRegistration } from "@jagentdesk/plugin/server/provider";
import { PluginAgentClientRegistry } from "./plugin-provider.js";
import { EventEmitter } from "node:events";
import { stat } from "node:fs/promises";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { type Logger } from "pino";
import type { UsageScope } from "@jagentdesk/plugin/server/usage";
import { expandTilde } from "../../utils/path.js";
import { withTimeout } from "../../utils/promise-timeout.js";
import {
  filterSelectableAgentModels,
  type AgentClient,
  type AgentClientAvailability,
  type AgentCreateConfigParent,
  type AgentMode,
  type AgentModelDefinition,
  type AgentOptionControl,
  type AgentProvider,
  type AgentSessionConfig,
  type FetchCatalogOptions,
  type ProviderCatalog,
  type ProviderRefreshContext,
  type ProviderSnapshotEntry,
  type ProviderUsageEnvironment,
} from "./agent-sdk-types.js";
import {
  ProviderCatalogCache,
  type PersistedProviderCatalogEntry,
} from "./provider-catalog-cache.js";
import {
  raceProviderRefreshAbort,
  runProviderRefreshWithDeadline,
} from "./provider-refresh-deadline.js";
import { type ManagedAgent } from "./agent-manager.js";
import {
  classifyModePrivilege,
  isDefaultAgentCreateConfigUnattended,
  mergeAgentModeMetadata,
  type AgentModePrivilege,
} from "./create-agent-mode.js";
import { type WorkspaceGitService } from "../workspace-git-service.js";
import { type ManagedProcessRegistry } from "../managed-processes/managed-processes.js";
import { type OpenCodeBridge } from "./providers/opencode/bridge.js";
import {
  buildProviderUsageLaunch,
  createProviderEnv,
  type AgentProviderRuntimeSettingsMap,
  type ProviderOverride,
} from "./provider-launch-config.js";
import {
  buildProviderRegistry,
  shutdownAgentClients,
  type ClaudeSpawnEnvResolver,
  type OpenCodeProviderInjectionResolver,
  type ProviderDefinition,
} from "./provider-registry.js";
import { BUILTIN_PROVIDER_IDS } from "@jagentdesk/protocol/provider-manifest";
import {
  applyMutableProviderConfigToOverrides,
  type MutableDaemonConfig,
} from "../daemon-config-store.js";
import {
  formatProviderDiagnostic,
  formatProviderDiagnosticError,
} from "./providers/diagnostic-utils.js";
import { type HubExecutionAgentValidationIssue } from "@jagentdesk/protocol/messages";
import {
  type AgentConfigurationValidationInput,
  validateAgentConfigurationAgainstProvider,
} from "./agent-configuration-validator.js";
import { ProviderInstallations } from "./provider-installation/provider-installations.js";
import { type ProviderOptions } from "@jagentdesk/protocol/agent-types";

const USAGE_PROVIDER_ACTIVITY_TIMEOUT_MS = 5_000;
const USAGE_PROVIDER_ACTIVITY_TTL_MS = 300_000;
type TargetUsageScope = Extract<UsageScope, { kind: "session" }>;
interface TargetUsageScopeCacheEntry {
  at: number;
  scope: Promise<TargetUsageScope>;
}

const DEFAULT_REFRESH_TIMEOUT_MS = 120_000;

const MAX_REFRESH_TIMEOUT_MS = 2_147_483_647;

const DEFAULT_DIAGNOSTIC_TIMEOUT_MS = 120_000;

const PROVIDER_REFRESH_DEADLINE_ENV = "JAGENTDESK_PROVIDER_REFRESH_TIMEOUT_MS";

/**
 * How long a background refresh waits on one workspace directory check. A stalled network or
 * FUSE mount keeps its target rather than holding up every other workspace's refresh.
 */
const WORKSPACE_DIRECTORY_CHECK_TIMEOUT_MS = 1_000;
export const GLOBAL_PROVIDER_SNAPSHOT_KEY = "jagentdesk:global";

function validRefreshDeadline(value: unknown): number | undefined {
  return typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value > 0 &&
    value <= MAX_REFRESH_TIMEOUT_MS
    ? value
    : undefined;
}

function providerRefreshDeadline(configured: number | undefined): number {
  const explicit = validRefreshDeadline(configured);
  if (explicit !== undefined) return explicit;
  return (
    validRefreshDeadline(Number(process.env[PROVIDER_REFRESH_DEADLINE_ENV])) ??
    DEFAULT_REFRESH_TIMEOUT_MS
  );
}

function resolveDiagnosticTimeoutMs(option: number | undefined, refreshTimeoutMs: number): number {
  if (typeof option === "number" && Number.isFinite(option) && option > 0) {
    return option;
  }
  return Math.max(refreshTimeoutMs, DEFAULT_DIAGNOSTIC_TIMEOUT_MS);
}

function omitProviderOverrides(
  overrides: Record<string, ProviderOverride> | undefined,
  providers: readonly string[],
): Record<string, ProviderOverride> | undefined {
  if (!overrides || providers.length === 0) return overrides;
  const nextOverrides = { ...overrides };
  for (const provider of providers) delete nextOverrides[provider];
  return Object.keys(nextOverrides).length > 0 ? nextOverrides : undefined;
}

type ProviderSnapshotChangeListener = (entries: ProviderSnapshotEntry[], cwd: string) => void;

export interface ProviderSnapshotManagerOptions {
  logger: Logger;
  runtimeSettings?: AgentProviderRuntimeSettingsMap;
  providerOverrides?: Record<string, ProviderOverride>;
  workspaceGitService?: Pick<WorkspaceGitService, "resolveRepoRoot">;
  managedProcesses?: ManagedProcessRegistry;
  isDev?: boolean;
  extraClients?: Partial<Record<AgentProvider, AgentClient>>;
  refreshTimeoutMs?: number;
  backgroundRefresh?: { intervalMs: number; timers?: ProviderRefreshTimers };
  /** Optional path to persist non-background provider catalogs across daemon restarts. */
  catalogCachePath?: string;
  diagnosticTimeoutMs?: number;
  /** Checks that a workspace directory still exists before a background refresh probes it. */
  statWorkspaceDirectory?: (cwd: string) => Promise<unknown>;
  openCodeBridge?: OpenCodeBridge;
  openCodeProviderInjection?: OpenCodeProviderInjectionResolver;
  claudeSpawnEnv?: ClaudeSpawnEnvResolver;
  /**
   * Asks a custom API provider's endpoint before its catalog (spec 04 §5). Throws when the
   * endpoint refuses; the provider then shows `error` and background refresh leaves it alone
   * until its config changes or someone refreshes it.
   */
  checkApiProviderEndpoint?: (provider: AgentProvider) => Promise<void>;
}

interface ProviderSnapshotRefreshOptions {
  cwd: string;
  providers?: AgentProvider[];
}

interface ProviderSnapshotWarmUpOptions {
  cwd?: string | null;
  providers?: AgentProvider[];
}

interface ProviderSnapshotReadOptions {
  cwd?: string | null;
  providers?: AgentProvider[];
  wait?: boolean;
}

interface ApplyMutableProviderConfigOptions {
  removeProviders?: readonly string[];
  replace?: boolean;
  /** Replaces the startup-derived base overrides (spec 34.6 hot reload from persisted config). */
  baseOverrides?: Record<string, ProviderOverride>;
  /**
   * Providers to refresh even if their resolved config did not change, e.g. a custom provider
   * whose API key (kept outside the config) was just saved.
   */
  changedProviders?: readonly string[];
}

export interface StagedMutableProviderConfig {
  agentManagerState: AgentManagerProviderState;
  publish(): void;
  rollback(): void;
}

interface ProviderSnapshotProviderOptions {
  cwd?: string | null;
  provider: AgentProvider;
  wait?: boolean;
}

export interface ResolveProviderCreateConfigOptions {
  cwd?: string | null;
  provider: AgentProvider;
  requestedMode: string | undefined;
  providerOptions: ProviderOptions | undefined;
  parent: ManagedAgent | null;
  unattended: boolean;
}

export interface ResolvedProviderCreateConfig {
  modeId: string | undefined;
  providerOptions: ProviderOptions | undefined;
  /**
   * The provider's default model in this folder's catalogue, which the lookup has already loaded.
   * A create without a model uses it instead of asking the provider for the catalogue again.
   */
  defaultModelId?: string;
}

interface ResolveDefaultModelOptions {
  provider: AgentProvider;
  requestedModel?: string | null;
  cwd?: string;
}

export interface ProviderDiagnosticResult {
  provider: AgentProvider;
  diagnostic: string;
}

export interface AgentManagerProviderState {
  providerDefinitions: Partial<
    Record<
      AgentProvider,
      Pick<ProviderDefinition, "enabled" | "derivedFromProviderId" | "applyToolPolicy">
    >
  >;
  clients: Partial<Record<AgentProvider, AgentClient>>;
}

interface ProviderLoadOptions {
  background?: boolean;
  snapshotCwd: string;
  providers: AgentProvider[];
  catalogScope: ProviderCatalogScope;
  force: boolean;
  /** Probe again a provider whose catalogue failed (Paseo #11642); a passive read never does. */
  retryError?: boolean;
}

interface ProviderLoad {
  promise: Promise<void>;
}

interface MutableProviderState {
  baseProviderOverrides: Record<string, ProviderOverride> | undefined;
  runtimeSettings: AgentProviderRuntimeSettingsMap | undefined;
  providerOverrides: Record<string, ProviderOverride> | undefined;
  providerRegistry: Record<AgentProvider, ProviderDefinition>;
  providerClients: Record<AgentProvider, AgentClient>;
  snapshots: Map<string, Map<AgentProvider, ProviderSnapshotEntry>>;
  providerLoads: Map<string, Map<AgentProvider, ProviderLoad>>;
}

type ProviderCatalogScope = { scope: "global" } | { scope: "workspace"; cwd: string };

interface ProviderSnapshotTarget {
  snapshotCwd: string;
  catalogScope: ProviderCatalogScope;
}

/** A provider addresses models by ID; repeated rows retain the first definition. */
function normalizeModelCatalog(models: AgentModelDefinition[]): AgentModelDefinition[] {
  const ids = new Set<string>();
  const unique = models.filter((model) => {
    if (ids.has(model.id)) return false;
    ids.add(model.id);
    return true;
  });
  return unique.length === models.length ? models : unique;
}

export class ProviderSnapshotManager {
  private readonly usageActivityCache = new Map<AgentProvider, { at: number; active: boolean }>();
  private readonly snapshots = new Map<string, Map<AgentProvider, ProviderSnapshotEntry>>();

  private readonly providerLoads = new Map<string, Map<AgentProvider, ProviderLoad>>();
  private readonly statWorkspaceDirectory: (cwd: string) => Promise<unknown>;
  /** One directory check per cwd at a time, so a stalled mount can't pile up blocked stats. */
  private readonly directoryChecks = new Map<string, Promise<boolean>>();

  private readonly events = new EventEmitter();

  private destroyed = false;

  private readonly stopped = new AbortController();

  private readonly refreshSchedule: ProviderRefreshSchedule | null;

  private readonly catalogCache: ProviderCatalogCache | null;

  /**
   * Discoveries in flight for an on-demand provider, by persisted catalogue key. Equal keys share
   * one provider process however many snapshot cwds load the provider at once.
   */
  private readonly sharedDiscoveries = new Map<string, Promise<SharedCatalogDiscovery>>();

  private refreshTimeoutMs: number;

  private diagnosticTimeoutMs: number;

  private readonly logger: Logger;

  private readonly workspaceGitService?: Pick<WorkspaceGitService, "resolveRepoRoot">;

  private readonly managedProcesses?: ManagedProcessRegistry;

  private readonly openCodeBridge?: OpenCodeBridge;

  private readonly openCodeProviderInjection?: OpenCodeProviderInjectionResolver;

  private readonly claudeSpawnEnv?: ClaudeSpawnEnvResolver;

  private readonly checkApiProviderEndpoint?: (provider: AgentProvider) => Promise<void>;

  /** One endpoint check per provider at a time, shared by every snapshot cwd refreshing it. */
  private readonly endpointChecks = new Map<AgentProvider, Promise<void>>();

  /** Custom API providers whose endpoint refused the last check; background refresh skips them. */
  private readonly endpointRejected = new Set<AgentProvider>();

  private readonly isDev: boolean;

  private readonly pluginProviders: PluginAgentClientRegistry;

  private readonly extraClients: Partial<Record<AgentProvider, AgentClient>>;

  private runtimeSettings: AgentProviderRuntimeSettingsMap | undefined;

  private providerOverrides: Record<string, ProviderOverride> | undefined;

  private baseProviderOverrides: Record<string, ProviderOverride> | undefined;

  private providerRegistry: Record<AgentProvider, ProviderDefinition>;
  private readonly targetUsageScopes = new Map<string, TargetUsageScopeCacheEntry>();

  private providerClients: Record<AgentProvider, AgentClient>;

  private readonly ownedClients = new Set<AgentClient>();

  readonly installations: ProviderInstallations;

  private pluginProvidersSettled = false;

  constructor(options: ProviderSnapshotManagerOptions) {
    this.logger = options.logger;
    this.statWorkspaceDirectory = options.statWorkspaceDirectory ?? stat;
    this.catalogCache = options.catalogCachePath
      ? new ProviderCatalogCache(options.catalogCachePath, this.logger)
      : null;
    this.pluginProviders = new PluginAgentClientRegistry(
      options.logger.child({ module: "plugin-providers" }),
    );
    this.workspaceGitService = options.workspaceGitService;
    this.managedProcesses = options.managedProcesses;
    this.openCodeBridge = options.openCodeBridge;
    this.openCodeProviderInjection = options.openCodeProviderInjection;
    this.claudeSpawnEnv = options.claudeSpawnEnv;
    this.checkApiProviderEndpoint = options.checkApiProviderEndpoint;
    this.isDev = options.isDev === true;
    this.extraClients = options.extraClients ?? {};
    this.runtimeSettings = options.runtimeSettings;
    this.providerOverrides = options.providerOverrides;
    this.baseProviderOverrides = options.providerOverrides;
    this.refreshTimeoutMs = providerRefreshDeadline(options.refreshTimeoutMs);
    this.diagnosticTimeoutMs = resolveDiagnosticTimeoutMs(
      options.diagnosticTimeoutMs,
      this.refreshTimeoutMs,
    );
    this.providerRegistry = this.buildRegistry();
    this.providerClients = { ...this.extraClients } as Record<AgentProvider, AgentClient>;
    for (const client of Object.values(this.providerClients)) this.ownedClients.add(client);
    this.installations = new ProviderInstallations({
      logger: options.logger.child({ module: "provider-installations" }),
      resolveClient: (provider) => {
        const definition = this.providerRegistry[provider];
        return definition ? this.ensureClient(provider, definition) : null;
      },
      refreshProvider: (provider) => this.refreshSettingsSnapshot({ providers: [provider] }),
    });
    this.refreshSchedule = options.backgroundRefresh
      ? new ProviderRefreshSchedule({
          intervalMs: options.backgroundRefresh.intervalMs,
          timers: options.backgroundRefresh.timers ?? systemProviderRefreshTimers,
          refresh: (provider) => this.refreshInBackground(provider),
          logger: options.logger,
        })
      : null;
    this.updateRefreshProviders();
  }

  getSnapshot(cwd?: string): ProviderSnapshotEntry[] {
    const target = resolveProviderSnapshotTarget(cwd);
    return this.getSnapshotForTarget(target);
  }

  async refreshSnapshotForCwd(options: ProviderSnapshotRefreshOptions): Promise<void> {
    const snapshotCwd = resolveSnapshotCwd(options.cwd);
    const target = createWorkspaceSnapshotTarget(snapshotCwd);
    const providers = this.resolveRefreshProviders(options.providers);
    this.resetSnapshotToLoading(snapshotCwd, providers, { preserveExisting: false });
    this.emitChange(snapshotCwd);
    await this.refreshProviders(target, providers ?? this.getProviderIds());
  }

  async refreshSettingsSnapshot(
    options: Omit<ProviderSnapshotRefreshOptions, "cwd"> = {},
  ): Promise<void> {
    const target = createGlobalSnapshotTarget();
    const homeCwd = target.snapshotCwd;
    const providers = this.resolveRefreshProviders(options.providers);
    const providersToRefresh = providers ?? this.getProviderIds();
    this.refreshSchedule?.recordRefresh(providersToRefresh);

    this.clearCachedProviders(providers);
    this.resetSnapshotToLoading(homeCwd, providers, { preserveExisting: false });
    this.emitChange(homeCwd);
    await this.refreshProviders(target, providersToRefresh);
  }

  async warmUpSnapshotForCwd(options: ProviderSnapshotWarmUpOptions): Promise<void> {
    const target = resolveProviderSnapshotTarget(options.cwd);
    const snapshotCwd = target.snapshotCwd;
    const providers = this.resolveRefreshProviders(options.providers);
    if (options.providers && providers?.length === 0) {
      return;
    }

    const providersToWarm = this.resolveProvidersToWarm(snapshotCwd, providers);
    if (providersToWarm.length === 0) {
      return;
    }
    await this.warmUp(target, providersToWarm);
  }

  async refresh(options: ProviderSnapshotRefreshOptions): Promise<void> {
    await this.refreshSnapshotForCwd(options);
  }

  listRegisteredProviderIds(): AgentProvider[] {
    return this.getProviderIds();
  }

  hasProvider(provider: AgentProvider): boolean {
    return Object.prototype.hasOwnProperty.call(this.providerRegistry, provider);
  }

  supportsConfigRequiredProvider(provider: AgentProvider): boolean {
    return this.pluginProviders.definitions()[provider]?.requiresConfiguration === true;
  }

  getProviderLabel(provider: AgentProvider): string {
    return this.providerRegistry[provider]?.label ?? provider;
  }

  /** Enabled providers that configure their own env or command, for host usage discovery. */
  listProviderEnvironments(): ProviderUsageEnvironment[] {
    return Object.entries(this.providerRegistry).flatMap(([provider, definition]) => {
      const runtimeSettings = definition.configuration?.runtimeSettings;
      if (!definition.enabled || (!runtimeSettings?.env && !runtimeSettings?.command)) return [];
      const baseProvider = definition.derivedFromProviderId ?? provider;
      const env = createProviderEnv({ baseEnv: process.env, runtimeSettings });
      const { command, args } = buildProviderUsageLaunch(baseProvider, runtimeSettings, env);
      return [
        {
          provider: baseProvider,
          label: definition.label,
          env,
          configuredEnvKeys: Object.keys(runtimeSettings.env ?? {}),
          launch: { command, args },
        },
      ];
    });
  }

  getAgentManagerProviderState(): AgentManagerProviderState {
    const providerDefinitions: AgentManagerProviderState["providerDefinitions"] = {};
    const clients: AgentManagerProviderState["clients"] = {};
    for (const [provider, definition] of Object.entries(this.providerRegistry)) {
      providerDefinitions[provider] = {
        enabled: definition.enabled,
        derivedFromProviderId: definition.derivedFromProviderId,
        applyToolPolicy: definition.applyToolPolicy,
      };
      if (definition.enabled) {
        clients[provider] = this.ensureClient(provider, definition);
      }
    }
    for (const [provider, client] of Object.entries(this.extraClients)) {
      if (client) {
        clients[provider] = client;
      }
    }
    return { providerDefinitions, clients };
  }

  settlePluginProviders(): void {
    if (this.pluginProvidersSettled) return;
    this.pluginProvidersSettled = true;
    this.warnUnknownProviderOverrides();
  }

  private warnUnknownProviderOverrides(): void {
    if (!this.pluginProvidersSettled) return;
    for (const [provider, override] of Object.entries(this.providerOverrides ?? {})) {
      if (!override.extends && !this.providerRegistry[provider])
        this.logger.warn({ provider }, "Provider override matches no registered provider");
    }
  }

  replacePluginProviders(
    registrations: readonly ProviderRegistration[],
  ): AgentManagerProviderState {
    for (const registration of registrations) {
      if (BUILTIN_PROVIDER_IDS.includes(registration.id) || this.extraClients[registration.id])
        throw new Error(`Plugin provider '${registration.id}' conflicts with a built-in provider`);
    }
    const previousPlugins = this.pluginProviders.definitions();
    this.pluginProviders.replace(registrations);
    const plugins = this.pluginProviders.definitions();
    const definitions = this.buildRegistry();
    for (const provider of new Set([
      ...Object.keys(this.providerRegistry),
      ...Object.keys(definitions),
    ])) {
      const before = this.providerRegistry[provider];
      const after = definitions[provider];
      const registrationChanged =
        previousPlugins[provider] !== plugins[provider] &&
        !this.providerOverrides?.[provider]?.extends;
      if (registrationChanged || !before || !after) {
        delete this.providerClients[provider];
      } else definitions[provider] = before;
    }
    this.usageActivityCache.clear();
    this.providerRegistry = definitions;
    this.updateRefreshProviders();
    this.warnUnknownProviderOverrides();
    for (const cwd of this.snapshots.keys()) {
      this.providerLoads.delete(cwd);
      this.snapshots.set(cwd, this.reconcileSnapshotForRegistry(cwd));
      this.emitChange(cwd);
    }
    return this.getAgentManagerProviderState();
  }

  private ensureClient(provider: AgentProvider, definition: ProviderDefinition): AgentClient {
    const existing = this.providerClients[provider];
    if (existing) {
      return existing;
    }
    const client = definition.createClient(this.logger);
    this.providerClients[provider] = client;
    this.ownedClients.add(client);
    return client;
  }

  async isProviderActiveForUsage(
    provider: string,
    options: { forceRefresh?: boolean; timeoutMs?: number; ttlMs?: number } = {},
  ): Promise<boolean> {
    const matching = Object.keys(this.providerRegistry)
      .map((id) => ({ id, definition: this.providerRegistry[id] }))
      .filter(
        (candidate): candidate is { id: AgentProvider; definition: ProviderDefinition } =>
          candidate.definition !== undefined &&
          candidate.definition.enabled &&
          (candidate.id === provider || candidate.definition.derivedFromProviderId === provider),
      );
    if (matching.length === 0) return false;

    const forceRefresh = options.forceRefresh === true;
    const ttlMs = options.ttlMs ?? USAGE_PROVIDER_ACTIVITY_TTL_MS;
    const timeoutMs = options.timeoutMs ?? USAGE_PROVIDER_ACTIVITY_TIMEOUT_MS;
    const now = Date.now();

    const unresolved: Array<{ id: AgentProvider; definition: ProviderDefinition }> = [];
    if (forceRefresh) {
      unresolved.push(...matching);
    } else {
      for (const candidate of matching) {
        const cached = this.usageActivityCache.get(candidate.id);
        if (cached && now - cached.at < ttlMs) {
          if (cached.active) return true;
          continue;
        }
        unresolved.push(candidate);
      }
      if (unresolved.length === 0) return false;
    }

    const results = await Promise.all(
      unresolved.map(({ id, definition }) => this.probeUsageActivity(id, definition, timeoutMs)),
    );
    return results.some(Boolean);
  }

  private async probeUsageActivity(
    provider: AgentProvider,
    definition: ProviderDefinition,
    timeoutMs: number,
  ): Promise<boolean> {
    const generation = this.providerRegistry;
    const controller = new AbortController();
    const timedOut = Symbol("usage-provider-activity-timeout");
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<typeof timedOut>((finish) => {
      timer = setTimeout(() => {
        controller.abort();
        finish(timedOut);
      }, timeoutMs);
    });
    const probe = this.ensureClient(provider, definition)
      .isAvailable(controller.signal)
      .then(
        (active) => ({ ok: true as const, active }),
        () => ({ ok: false as const, active: false }),
      );
    try {
      const outcome = await Promise.race([probe, deadline]);
      if (outcome === timedOut) {
        // Fail open without caching when a slow probe misses the deadline; a subsequent read
        // picks up the real status once the provider snapshot finishes loading.
        return true;
      }
      if (outcome.ok && this.providerRegistry === generation) {
        this.usageActivityCache.set(provider, { at: Date.now(), active: outcome.active });
      }
      return outcome.active;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async resolveUsageLaunch(provider: string) {
    const definition = this.providerRegistry[provider];
    if (!definition?.enabled) return undefined;
    return this.ensureClient(provider, definition).resolveUsageLaunch?.();
  }

  async resolveTargetUsageScope(target: { provider: string; model?: string }) {
    let cached = this.targetUsageScopes.get(target.provider);
    if (!cached || Date.now() - cached.at >= 60_000) {
      const definition = this.providerRegistry[target.provider];
      if (!definition?.enabled) return null;
      const runtimeSettings = definition.configuration?.runtimeSettings;
      const env = createProviderEnv({ baseEnv: process.env, runtimeSettings });
      const scope = this.resolveUsageLaunch(target.provider).then((launch) => ({
        kind: "session" as const,
        provider: definition.derivedFromProviderId ?? target.provider,
        env,
        ...(launch ? { launch } : {}),
      }));
      cached = { at: Date.now(), scope };
      this.targetUsageScopes.set(target.provider, cached);
      void scope.catch(() => {
        if (this.targetUsageScopes.get(target.provider)?.scope === scope)
          this.targetUsageScopes.delete(target.provider);
      });
    }
    const scope = await cached.scope;
    return { ...scope, model: target.model };
  }

  async listProviders(input: ProviderSnapshotReadOptions = {}): Promise<ProviderSnapshotEntry[]> {
    const target = resolveProviderSnapshotTarget(input.cwd);
    if (input.wait) {
      await this.warmUpSnapshotForCwd({ cwd: input.cwd, providers: input.providers });
    }
    const providerFilter = input.providers ? new Set(input.providers) : null;
    const entries = this.getSnapshotForTarget(target);
    return providerFilter ? entries.filter((entry) => providerFilter.has(entry.provider)) : entries;
  }

  async getProvider(input: ProviderSnapshotProviderOptions): Promise<ProviderSnapshotEntry> {
    // A named lookup (creating an agent) retries a failed workspace catalogue, so fixing the
    // project (a Pi extension conflict) does not need a manual refresh (Paseo #11642).
    if (input.wait) await this.retryFailedWorkspaceProviders(input.cwd, [input.provider]);
    const entry = (await this.listProviders({ ...input, providers: [input.provider] })).find(
      (candidate) => candidate.provider === input.provider,
    );
    if (!entry) {
      throw new Error(`Provider ${input.provider} is not configured`);
    }
    return entry;
  }

  private async retryFailedWorkspaceProviders(
    cwd: string | null | undefined,
    providers: AgentProvider[],
  ): Promise<void> {
    const target = resolveProviderSnapshotTarget(cwd);
    if (target.catalogScope.scope !== "workspace") return;
    const snapshot = this.snapshots.get(target.snapshotCwd);
    const failed = providers.filter((provider) => snapshot?.get(provider)?.status === "error");
    if (!failed.length) return;
    await this.loadProviders({
      snapshotCwd: target.snapshotCwd,
      catalogScope: target.catalogScope,
      providers: failed,
      force: false,
      retryError: true,
    });
  }

  async validateAgentConfiguration(
    input: AgentConfigurationValidationInput,
  ): Promise<HubExecutionAgentValidationIssue[]> {
    if (!this.hasProvider(input.provider)) {
      return [
        {
          path: ["provider"],
          message: `Provider '${input.provider}' is not configured`,
        },
      ];
    }

    const provider = await this.getProvider({
      provider: input.provider,
      cwd: input.cwd,
      wait: true,
    });
    if (!provider.enabled) {
      return [{ path: ["provider"], message: `Provider '${input.provider}' is disabled` }];
    }
    if (provider.status !== "ready") {
      return [
        {
          path: ["provider"],
          message:
            provider.status === "error" && provider.error
              ? provider.error
              : `Provider '${input.provider}' is not available`,
        },
      ];
    }

    return validateAgentConfigurationAgainstProvider({
      input,
      provider,
    });
  }

  async listModels(input: ProviderSnapshotProviderOptions): Promise<AgentModelDefinition[]> {
    const entry = await this.getReadyProvider(input);
    return filterSelectableAgentModels(entry.models);
  }

  async listModes(input: ProviderSnapshotProviderOptions): Promise<AgentMode[]> {
    const entry = await this.getReadyProvider(input);
    return entry.modes ?? [];
  }

  classifyMode(input: {
    provider: AgentProvider;
    cwd: string;
    modeId: string | null;
    providerOptions?: ProviderOptions;
    controls?: AgentOptionControl[];
    availableModes?: readonly AgentMode[];
    useDefaultModeFallback?: boolean;
  }): AgentModePrivilege {
    const definition = this.providerRegistry[input.provider] as ProviderDefinition | undefined;
    const snapshotTarget = resolveProviderSnapshotTarget(input.cwd);
    const snapshotModes = this.snapshots
      .get(snapshotTarget.snapshotCwd)
      ?.get(input.provider)?.modes;
    const availableModes = mergeAgentModeMetadata(
      input.availableModes,
      mergeAgentModeMetadata(snapshotModes, definition?.modes),
    );
    const config: AgentSessionConfig = {
      provider: input.provider,
      cwd: input.cwd,
      ...(input.modeId ? { modeId: input.modeId } : {}),
      ...(input.providerOptions ? { providerOptions: input.providerOptions } : {}),
    };
    const isUnattended = definition
      ? definition.isCreateConfigUnattended({
          modeId: input.modeId,
          config,
          controls: input.controls,
          availableModes,
        })
      : isDefaultAgentCreateConfigUnattended({
          modeId: input.modeId,
          config,
          controls: input.controls,
          availableModes,
        });
    return classifyModePrivilege({
      provider: input.provider,
      modeId: input.modeId,
      isUnattended,
      availableModes,
      defaultModeId: input.useDefaultModeFallback ? definition?.defaultModeId : undefined,
    });
  }

  async resolveDefaultModel(input: ResolveDefaultModelOptions): Promise<string | undefined> {
    try {
      const trimmed = input.requestedModel?.trim();
      if (trimmed) {
        return trimmed;
      }
      const models = await this.listModels({
        provider: input.provider,
        cwd: input.cwd ? expandTilde(input.cwd) : undefined,
        wait: true,
      });
      const preferred = models.find((model) => model.isDefault) ?? models[0];
      return preferred?.id;
    } catch (error) {
      this.logger.warn({ err: error, provider: input.provider }, "Failed to resolve default model");
      return undefined;
    }
  }

  async isUnattendedCreateMode(
    provider: AgentProvider,
    cwd: string,
    modeId: string,
  ): Promise<boolean> {
    const entry = await this.getReadyProvider({ provider, cwd, wait: true });
    return this.requireProvider(provider).isCreateConfigUnattended({
      modeId,
      config: { provider, cwd, modeId },
      controls: [],
      availableModes: entry.modes ?? [],
    });
  }

  async resolveCreateConfig(
    input: ResolveProviderCreateConfigOptions,
  ): Promise<ResolvedProviderCreateConfig> {
    const entry = await this.getReadyProvider({
      cwd: input.cwd,
      provider: input.provider,
      wait: true,
    });
    const definition = this.requireProvider(input.provider);
    const parent = input.parent ? this.resolveParent(input.parent) : null;
    const resolved = definition.resolveCreateConfig({
      provider: input.provider,
      requestedMode: input.requestedMode,
      providerOptions: input.providerOptions,
      parent,
      unattended: input.unattended || parent?.isUnattended === true,
      availableModes: entry.modes ?? [],
    });
    const defaultModel = entry.models?.find((model) => model.isDefault) ?? entry.models?.[0];
    return defaultModel ? { ...resolved, defaultModelId: defaultModel.id } : resolved;
  }

  async getProviderDiagnostic(provider: AgentProvider): Promise<ProviderDiagnosticResult> {
    const definition = this.providerRegistry[provider];
    if (!definition) {
      return {
        provider,
        diagnostic: formatProviderDiagnostic(provider, [
          { label: "Error", value: `Provider ${provider} is not configured` },
        ]),
      };
    }

    const baseDiagnosticPromise = this.getBaseProviderDiagnostic(provider, definition);
    const snapshotEntryPromise = this.refreshDiagnosticSnapshotEntry(provider, definition);
    const [baseDiagnostic, entry] = await Promise.all([
      baseDiagnosticPromise,
      snapshotEntryPromise,
    ]);

    const modelCount = entry.status === "ready" ? String(entry.models?.length ?? 0) : "—";
    const status = formatProviderStatus(entry);
    const diagnostic = `${baseDiagnostic}\n  Models: ${modelCount}\n  Status: ${status}`;
    return { provider, diagnostic };
  }

  applyMutableProviderConfig(
    mutableProviders: MutableDaemonConfig["providers"] | undefined,
    options: ApplyMutableProviderConfigOptions = {},
  ): AgentManagerProviderState {
    const staged = this.stageMutableProviderConfig(mutableProviders, options);
    try {
      staged.publish();
      return staged.agentManagerState;
    } catch (error) {
      staged.rollback();
      throw error;
    }
  }

  stageMutableProviderConfig(
    mutableProviders: MutableDaemonConfig["providers"] | undefined,
    options: ApplyMutableProviderConfigOptions = {},
  ): StagedMutableProviderConfig {
    const previous = this.captureMutableProviderState();
    // Spec 34.6: a save/delete must reach every session listening for snapshot
    // changes even when no client has pulled a snapshot in this daemon process
    // yet — prime the global snapshot so publish() has a cwd to emit for.
    if (this.snapshots.size === 0) {
      this.snapshots.set(
        GLOBAL_PROVIDER_SNAPSHOT_KEY,
        this.reconcileSnapshotForRegistry(GLOBAL_PROVIDER_SNAPSHOT_KEY),
      );
    }
    const snapshotCwds = Array.from(this.snapshots.keys());
    try {
      if (options.baseOverrides !== undefined) {
        this.baseProviderOverrides = options.baseOverrides;
      }
      if (options.replace) {
        this.baseProviderOverrides = undefined;
        this.runtimeSettings = undefined;
      } else {
        this.baseProviderOverrides = omitProviderOverrides(
          this.baseProviderOverrides,
          options.removeProviders ?? [],
        );
      }
      // Removed providers must not come back through the runtime toggles either.
      const filteredMutableProviders = omitProviderOverrides(
        mutableProviders,
        options.removeProviders ?? [],
      );
      this.providerOverrides = applyMutableProviderConfigToOverrides(
        this.baseProviderOverrides,
        filteredMutableProviders,
      );
      // The mutable config is the complete provider source after startup. Keeping
      // startup-derived runtime settings here would retain removed command/env fields.
      if (options.replace) this.runtimeSettings = undefined;
      this.usageActivityCache.clear();
      this.providerRegistry = this.buildRegistry();
      this.updateRefreshProviders();
      this.warnUnknownProviderOverrides();

      // Spec 04 §5: a save/delete refreshes the provider it touched, nothing else. Unchanged
      // providers keep their client (and the processes it owns), snapshot entries and in-flight
      // loads; rebuilding every client here leaked one `opencode serve` per edit and re-ran
      // Claude model discovery in every cached snapshot.
      const changed = this.resolveChangedProviders(previous, options.changedProviders ?? []);
      this.forgetChangedProviders(previous, changed);
      this.providerClients = { ...this.extraClients } as Record<AgentProvider, AgentClient>;
      for (const [provider, client] of Object.entries(previous.providerClients)) {
        if (this.providerClients[provider] || changed.has(provider)) continue;
        if (this.providerRegistry[provider]?.enabled) this.providerClients[provider] = client;
      }

      for (const [cwd, loads] of previous.providerLoads) {
        const kept = new Map([...loads].filter(([provider]) => !changed.has(provider)));
        if (kept.size > 0) this.providerLoads.set(cwd, kept);
        else this.providerLoads.delete(cwd);
      }
      for (const cwd of this.snapshots.keys()) {
        this.snapshots.set(cwd, this.reconcileSnapshotForRegistry(cwd, changed));
      }

      return {
        agentManagerState: this.getAgentManagerProviderState(),
        publish: () => {
          this.retireReplacedClients(previous.providerClients);
          for (const cwd of snapshotCwds) {
            this.emitChange(cwd);
            const target =
              cwd === GLOBAL_PROVIDER_SNAPSHOT_KEY
                ? createGlobalSnapshotTarget()
                : createWorkspaceSnapshotTarget(cwd);
            const providers = this.resolveProvidersToWarm(cwd);
            if (providers.length > 0) void this.warmUp(target, providers);
          }
        },
        rollback: () => this.restoreMutableProviderState(previous),
      };
    } catch (error) {
      this.restoreMutableProviderState(previous);
      throw error;
    }
  }

  private captureMutableProviderState(): MutableProviderState {
    return {
      baseProviderOverrides: this.baseProviderOverrides,
      runtimeSettings: this.runtimeSettings,
      providerOverrides: this.providerOverrides,
      providerRegistry: this.providerRegistry,
      providerClients: this.providerClients,
      // Preserve the inner map identities: in-flight refreshes close over them.
      // Staging replaces active maps instead of mutating these originals.
      snapshots: new Map(this.snapshots),
      providerLoads: new Map(this.providerLoads),
    };
  }

  private restoreMutableProviderState(previous: MutableProviderState): void {
    this.baseProviderOverrides = previous.baseProviderOverrides;
    this.runtimeSettings = previous.runtimeSettings;
    this.providerOverrides = previous.providerOverrides;
    this.providerRegistry = previous.providerRegistry;
    this.updateRefreshProviders();
    this.providerClients = previous.providerClients;
    this.snapshots.clear();
    for (const [cwd, entries] of previous.snapshots) this.snapshots.set(cwd, entries);
    this.providerLoads.clear();
    for (const [cwd, loads] of previous.providerLoads) this.providerLoads.set(cwd, loads);
  }

  private forgetChangedProviders(
    previous: MutableProviderState,
    changed: ReadonlySet<AgentProvider>,
  ): void {
    this.targetUsageScopes.clear();
    for (const provider of changed) {
      this.endpointRejected.delete(provider);
      // Clear the persisted catalog of a removed provider. Config changes that affect
      // discovery (command/args/env/providerOptions) already alter the persisted cache key,
      // while static model overlays (`models`/`additionalModels`) are applied live on hydration.
      if (previous.providerRegistry[provider] && !this.providerRegistry[provider]) {
        this.catalogCache?.deleteProvider(provider);
      }
    }
  }

  /** Providers whose definition may differ from `previous`, plus those a caller names. */
  private resolveChangedProviders(
    previous: MutableProviderState,
    forced: readonly string[],
  ): Set<AgentProvider> {
    const changed = new Set<AgentProvider>(forced);
    const ids = new Set([
      ...Object.keys(previous.providerRegistry),
      ...Object.keys(this.providerRegistry),
    ]);
    for (const provider of ids) {
      const before = previous.providerRegistry[provider];
      const after = this.providerRegistry[provider];
      if (
        !before ||
        !after ||
        before.enabled !== after.enabled ||
        // Shown models only decide what pickers list first; editing them keeps the client and its
        // catalogue.
        JSON.stringify(withoutShownModels(previous.providerOverrides?.[provider])) !==
          JSON.stringify(withoutShownModels(this.providerOverrides?.[provider])) ||
        JSON.stringify(previous.runtimeSettings?.[provider]) !==
          JSON.stringify(this.runtimeSettings?.[provider])
      ) {
        changed.add(provider);
      }
    }
    // A derived provider inherits its base's launch settings.
    let grew = true;
    while (grew) {
      grew = false;
      for (const provider of ids) {
        if (changed.has(provider)) continue;
        const base =
          this.providerRegistry[provider]?.derivedFromProviderId ??
          previous.providerRegistry[provider]?.derivedFromProviderId;
        if (base && changed.has(base)) {
          changed.add(provider);
          grew = true;
        }
      }
    }
    return changed;
  }

  /**
   * Lets clients the registry no longer uses free what they hold while idle. Agents still running
   * on one keep it; a retired client cleans up after them.
   */
  private retireReplacedClients(previousClients: Record<AgentProvider, AgentClient>): void {
    const live = new Set<AgentClient>(Object.values(this.providerClients));
    for (const client of Object.values(this.extraClients)) if (client) live.add(client);
    for (const client of new Set(Object.values(previousClients))) {
      if (live.has(client) || !client.retire) continue;
      this.ownedClients.delete(client);
      client.retire().catch((error: unknown) => {
        this.logger.warn(
          { err: error, provider: client.provider },
          "Provider client retire failed",
        );
      });
    }
  }

  setRefreshTimeoutMs(refreshTimeoutMs: number | undefined): void {
    this.refreshTimeoutMs = providerRefreshDeadline(refreshTimeoutMs);
    this.diagnosticTimeoutMs = resolveDiagnosticTimeoutMs(undefined, this.refreshTimeoutMs);
  }

  on(event: "change", listener: ProviderSnapshotChangeListener): this {
    this.events.on(event, listener);
    return this;
  }

  off(event: "change", listener: ProviderSnapshotChangeListener): this {
    this.events.off(event, listener);
    return this;
  }

  async shutdown(): Promise<void> {
    this.stopped.abort(new Error("Provider snapshot manager stopped"));
    this.refreshSchedule?.dispose();
    await withTimeout(
      Promise.allSettled(
        [...this.providerLoads.values()].flatMap((loads) =>
          [...loads.values()].map((load) => load.promise),
        ),
      ),
      10_000,
      "Timed out stopping provider probes",
    ).catch((error) =>
      this.logger.warn({ err: error }, "Provider probes did not stop before shutdown"),
    );
    this.installations.close();
    // Materialize a client per enabled provider so provider-owned resources
    // (background processes, sockets, etc.) get a chance to release even when
    // a given provider hasn't been touched yet during this daemon's lifetime.
    this.getAgentManagerProviderState();
    await Promise.all([
      shutdownAgentClients(this.ownedClients, this.logger),
      this.catalogCache?.flush(),
    ]);
  }

  destroy(): void {
    this.stopped.abort(new Error("Provider snapshot manager stopped"));
    this.refreshSchedule?.dispose();
    this.destroyed = true;
    this.installations.close();
    this.events.removeAllListeners();
    this.snapshots.clear();
    this.providerLoads.clear();
  }

  private buildRegistry(): Record<AgentProvider, ProviderDefinition> {
    const registry = buildProviderRegistry(this.logger, {
      runtimeSettings: this.runtimeSettings,
      providerOverrides: this.providerOverrides,
      pluginProviders: this.pluginProviders.definitions(),
      workspaceGitService: this.workspaceGitService,
      managedProcesses: this.managedProcesses,
      openCodeBridge: this.openCodeBridge,
      isDev: this.isDev,
      openCodeProviderInjection: this.openCodeProviderInjection,
      claudeSpawnEnv: this.claudeSpawnEnv,
    });

    for (const [provider, client] of Object.entries(this.extraClients) as Array<
      [AgentProvider, AgentClient]
    >) {
      const definition = registry[provider];
      if (!definition) continue;
      registry[provider] = {
        ...definition,
        catalogRefresh: client.catalogRefresh ?? definition.catalogRefresh,
        createClient: () => client,
        resolveCreateConfig:
          client.resolveCreateConfig?.bind(client) ?? definition.resolveCreateConfig,
        isCreateConfigUnattended:
          client.isCreateConfigUnattended?.bind(client) ?? definition.isCreateConfigUnattended,
        fetchCatalog: (options, _client, context) => client.fetchCatalog(options, context),
        fetchRawCatalog: undefined,
        applyCatalogConfig: undefined,
      };
    }

    return registry;
  }

  private resolveParent(parent: ManagedAgent): AgentCreateConfigParent {
    const definition = this.requireProvider(parent.provider);
    return {
      provider: parent.provider,
      modeId: parent.currentModeId,
      isUnattended: definition.isCreateConfigUnattended({
        modeId: parent.currentModeId,
        // Provider defaults from `config.json` apply to the parent too, so classify on the
        // effective options while the stored overrides stay as they are.
        config: {
          ...parent.config,
          providerOptions: parent.effectiveOptions ?? parent.config.providerOptions,
        },
        controls: parent.controls,
        availableModes: mergeAgentModeMetadata(parent.availableModes, definition.modes),
      }),
    };
  }

  private getSnapshotForTarget(target: ProviderSnapshotTarget): ProviderSnapshotEntry[] {
    const providersToWarm = this.resolveProvidersToWarm(target.snapshotCwd);
    if (providersToWarm.length > 0) {
      void this.warmUp(target, providersToWarm);
    }
    return this.publishEntries(this.getOrCreateSnapshot(target.snapshotCwd));
  }

  /**
   * The entries a snapshot publishes: each provider's result with the user's current shown
   * models. They are overlaid here, not kept in the provider definition, so a checkbox toggle
   * never rebuilds a client or rediscovers a catalogue. The catalogue is never trimmed.
   */
  private publishEntries(
    entries: Map<AgentProvider, ProviderSnapshotEntry>,
  ): ProviderSnapshotEntry[] {
    const shownModels = collectShownModels(this.providerOverrides);
    const published = entriesToArray(entries);
    for (const entry of published) {
      const shown = shownModels.get(entry.provider);
      if (shown) entry.shownModels = [...shown];
      else delete entry.shownModels;
    }
    return published;
  }

  private async getReadyProvider(
    input: ProviderSnapshotProviderOptions,
  ): Promise<ProviderSnapshotEntry> {
    const entry = await this.getProvider(input);
    if (!entry.enabled) {
      throw new Error(`Provider '${entry.provider}' is disabled`);
    }
    if (entry.status === "ready") {
      return entry;
    }
    if (entry.status === "error") {
      throw new Error(entry.error ?? `Failed to load provider '${entry.provider}'`);
    }
    throw new Error(`Provider '${entry.provider}' is not available`);
  }

  private requireProvider(provider: AgentProvider): ProviderDefinition {
    const definition = this.providerRegistry[provider];
    if (!definition) {
      throw new Error(`Provider ${provider} is not configured`);
    }
    return definition;
  }

  private async refreshDiagnosticSnapshotEntry(
    provider: AgentProvider,
    definition: ProviderDefinition,
  ): Promise<ProviderSnapshotEntry> {
    try {
      const target = createGlobalSnapshotTarget();
      this.resetSnapshotToLoading(target.snapshotCwd, [provider], { preserveExisting: false });
      this.emitChange(target.snapshotCwd);
      await this.refreshProviders(target, [provider]);
      return await this.getProvider({ provider, wait: false });
    } catch (error) {
      return {
        provider,
        status: "error",
        enabled: definition.enabled,
        source: this.getProviderSource(provider),
        label: definition.label,
        description: definition.description,
        iconSvg: definition.iconSvg,
        docsUrl: definition.docsUrl,
        defaultModeId: definition.defaultModeId,
        ...launchWrapEntry(definition),
        error: toErrorMessage(error),
      };
    }
  }

  private async getBaseProviderDiagnostic(
    provider: AgentProvider,
    definition: ProviderDefinition,
  ): Promise<string> {
    try {
      const client = this.ensureClient(provider, definition);
      if (client.getDiagnostic) {
        return (
          await withTimeout(
            client.getDiagnostic({
              // The report and the Installation row show one answer for the version.
              inspectInstallation: async () =>
                (await this.installations.inspect(provider, { refresh: true }))?.inspection,
            }),
            this.diagnosticTimeoutMs,
            `Timed out collecting ${definition.label ?? provider} diagnostic after ${
              this.diagnosticTimeoutMs
            }ms`,
          )
        ).diagnostic;
      }
      return formatProviderDiagnostic(definition.label ?? provider, [
        { label: "Diagnostic", value: "No diagnostic available" },
      ]);
    } catch (error) {
      return formatProviderDiagnosticError(definition.label ?? provider, error);
    }
  }

  private getProviderSource(provider: AgentProvider): ProviderSnapshotEntry["source"] {
    if (this.pluginProviders.has(provider)) return "custom";
    const isBuiltin = BUILTIN_PROVIDER_IDS.includes(provider);
    return !isBuiltin && this.providerOverrides?.[provider]?.extends ? "custom" : "builtin";
  }

  private createLoadingEntries(): Map<AgentProvider, ProviderSnapshotEntry> {
    const entries = new Map<AgentProvider, ProviderSnapshotEntry>();
    for (const provider of this.getProviderIds()) {
      const definition = this.providerRegistry[provider];
      entries.set(provider, {
        provider,
        status: "loading",
        enabled: definition?.enabled ?? true,
        source: this.getProviderSource(provider),
        label: definition?.label,
        description: definition?.description,
        iconSvg: definition?.iconSvg,
        docsUrl: definition?.docsUrl,
        defaultModeId: definition?.defaultModeId ?? null,
        ...launchWrapEntry(definition),
      });
    }
    return entries;
  }

  /**
   * Rebuilds a snapshot for the current registry. `changed` limits the reset: other providers keep
   * their entry as is. Without it every provider goes back to loading.
   */
  private reconcileSnapshotForRegistry(
    cwd: string,
    changed?: ReadonlySet<AgentProvider>,
  ): Map<AgentProvider, ProviderSnapshotEntry> {
    const existing = this.snapshots.get(cwd);
    const entries = new Map<AgentProvider, ProviderSnapshotEntry>();

    for (const provider of this.getProviderIds()) {
      const definition = this.providerRegistry[provider];
      const current = existing?.get(provider);
      if (changed && !changed.has(provider) && current) {
        entries.set(provider, current);
        continue;
      }
      const metadata = {
        provider,
        enabled: definition?.enabled ?? true,
        source: this.getProviderSource(provider),
        label: definition?.label,
        description: definition?.description,
        iconSvg: definition?.iconSvg,
        docsUrl: definition?.docsUrl,
        defaultModeId: definition?.defaultModeId ?? null,
        ...launchWrapEntry(definition),
      };

      if (!definition?.enabled) {
        entries.set(provider, {
          ...metadata,
          status: "unavailable",
          enabled: false,
        });
        continue;
      }

      entries.set(provider, {
        ...metadata,
        status: "loading",
        enabled: true,
        models: current?.models,
        modes: current?.modes,
        fetchedAt: current?.fetchedAt,
      });
    }

    return entries;
  }

  private async warmUp(target: ProviderSnapshotTarget, providers?: AgentProvider[]): Promise<void> {
    const providersToRefresh = providers ?? this.getProviderIds();

    await this.loadProviders({
      snapshotCwd: target.snapshotCwd,
      catalogScope: target.catalogScope,
      providers: providersToRefresh,
      force: false,
    });
  }

  private async refreshProviders(
    target: ProviderSnapshotTarget,
    providers: AgentProvider[],
  ): Promise<void> {
    await this.loadProviders({
      snapshotCwd: target.snapshotCwd,
      catalogScope: target.catalogScope,
      providers,
      force: true,
    });
  }

  private resolveProvidersToWarm(cwd: string, providers?: AgentProvider[]): AgentProvider[] {
    const providersToInspect = providers ?? this.getProviderIds();
    const snapshot = this.snapshots.get(cwd);
    if (!snapshot) {
      this.resetSnapshotToLoading(cwd, providers);
      return providersToInspect;
    }

    const missingProviders = providersToInspect.filter((provider) => !snapshot.has(provider));
    if (missingProviders.length > 0) {
      this.resetSnapshotToLoading(cwd, missingProviders);
    }

    return providersToInspect.filter((provider) => snapshot.get(provider)?.status === "loading");
  }

  private clearCachedProviders(providers?: AgentProvider[]): void {
    const providerSet = providers ? new Set(providers) : null;
    const loadingEntries = this.createLoadingEntries();

    for (const [cwd, providerLoads] of Array.from(this.providerLoads.entries())) {
      if (!providerSet) {
        this.providerLoads.delete(cwd);
        continue;
      }

      for (const provider of providerSet) {
        providerLoads.delete(provider);
      }
      if (providerLoads.size === 0) {
        this.providerLoads.delete(cwd);
      }
    }

    for (const [cwd, snapshot] of this.snapshots.entries()) {
      if (!providerSet) {
        snapshot.clear();
        for (const [provider, entry] of loadingEntries) {
          snapshot.set(provider, entry);
        }
        this.emitChange(cwd);
        continue;
      }

      let changed = false;
      for (const provider of providerSet) {
        const loadingEntry = loadingEntries.get(provider);
        if (!loadingEntry) continue;
        snapshot.set(provider, loadingEntry);
        changed = true;
      }
      if (changed) {
        this.emitChange(cwd);
      }
    }
  }

  private async loadProviders(options: ProviderLoadOptions): Promise<void> {
    await Promise.allSettled(
      options.providers.map((provider) => this.loadProvider({ ...options, provider })),
    );
  }

  private loadProvider(options: ProviderLoadOptions & { provider: AgentProvider }): Promise<void> {
    const definition = this.providerRegistry[options.provider];
    if (this.destroyed || !definition) {
      return Promise.resolve();
    }

    const existingLoad = this.getProviderLoad(options.snapshotCwd, options.provider);
    if (existingLoad && !options.force) {
      return existingLoad.promise;
    }
    const existingEntry = this.snapshots.get(options.snapshotCwd)?.get(options.provider);
    const retriesError = options.retryError === true && existingEntry?.status === "error";
    if (existingEntry && existingEntry.status !== "loading" && !options.force && !retriesError) {
      return Promise.resolve();
    }

    const load: ProviderLoad = {
      promise: Promise.resolve(),
    };
    this.setProviderLoad(options.snapshotCwd, options.provider, load);
    load.promise = Promise.resolve()
      .then(() =>
        this.refreshProvider({
          snapshotCwd: options.snapshotCwd,
          catalogScope: options.catalogScope,
          provider: options.provider,
          definition,
          load,
          force: options.force,
          background: options.background,
        }),
      )
      .finally(() => {
        const providerLoads = this.providerLoads.get(options.snapshotCwd);
        if (providerLoads?.get(options.provider) === load) {
          providerLoads.delete(options.provider);
        }
        if (providerLoads?.size === 0) {
          this.providerLoads.delete(options.snapshotCwd);
        }
      });
    return load.promise;
  }

  private async refreshProvider(options: {
    snapshotCwd: string;
    catalogScope: ProviderCatalogScope;
    provider: AgentProvider;
    definition: ProviderDefinition;
    load: ProviderLoad;
    force: boolean;
    background?: boolean;
  }): Promise<void> {
    const { snapshotCwd, catalogScope, provider, definition, load, force } = options;
    // Resolved on every read: a config change may swap the cwd's map while this load runs and
    // keeps it, for a provider whose config did not change.
    const snapshot = () => this.getOrCreateSnapshot(snapshotCwd);
    const base = {
      provider,
      source: this.getProviderSource(provider),
      label: definition.label,
      description: definition.description,
      iconSvg: definition.iconSvg,
      docsUrl: definition.docsUrl,
      defaultModeId: definition.defaultModeId,
      ...launchWrapEntry(definition),
    };
    const setEntry = (entry: ProviderSnapshotEntry) => {
      if (
        options.background &&
        entry.status !== "ready" &&
        snapshot().get(provider)?.status === "ready"
      )
        return false;
      if (!this.isCurrentProviderLoad(snapshotCwd, provider, load)) {
        return false;
      }
      const current = snapshot().get(provider);
      if (
        options.background &&
        current &&
        JSON.stringify({ ...current, fetchedAt: undefined }) ===
          JSON.stringify({ ...entry, fetchedAt: undefined })
      )
        return false;
      snapshot().set(provider, entry);
      this.emitChange(snapshotCwd);
      return true;
    };

    try {
      if (!definition.enabled) {
        setEntry({ ...base, status: "unavailable", enabled: false });
        return;
      }

      const client = this.ensureClient(provider, definition);
      const applyCatalogConfig = definition.applyCatalogConfig ?? ((catalog) => catalog);
      // A plain load may reuse the persisted catalogue of an on-demand provider; a manual or
      // background refresh always asks the provider again.
      const readsPersistedCatalog = !force && !options.background;
      const catalogOptions = createFetchCatalogOptions(
        catalogScope,
        options.background ? false : force,
      );
      const outcome = await runProviderRefreshWithDeadline({
        label: definition.label,
        timeoutMs: this.refreshTimeoutMs,
        signal: this.stopped.signal,
        operation: (context) =>
          this.probeCatalog({
            context,
            provider,
            definition,
            client,
            catalogOptions,
            readsPersistedCatalog,
          }),
      });
      if (outcome.kind === "unavailable") {
        setEntry({ ...base, status: "unavailable", enabled: true });
        return;
      }
      if (outcome.kind === "error") {
        setEntry({ ...base, status: "error", enabled: true, error: outcome.message });
        return;
      }
      if (outcome.kind === "hydrated") {
        const { persisted } = outcome;
        const hydratedCatalog = applyCatalogConfig(persisted.catalog);
        setEntry({
          ...base,
          defaultModeId:
            hydratedCatalog.defaultModeId === undefined
              ? definition.defaultModeId
              : hydratedCatalog.defaultModeId,
          status: "ready",
          enabled: true,
          models: normalizeModelCatalog(hydratedCatalog.models),
          modes: hydratedCatalog.modes,
          fetchedAt: persisted.fetchedAt,
        });
        return;
      }

      const { rawCatalog, binaryFingerprint, persistedCacheKey } = outcome;
      const catalog = applyCatalogConfig(rawCatalog);
      if (options.background && catalog.incomplete && snapshot().get(provider)?.status === "ready")
        return;
      const models = normalizeModelCatalog(catalog.models);
      if (models.length !== catalog.models.length) {
        this.logger.warn(
          { provider, discardedRows: catalog.models.length - models.length },
          "Provider catalog contains repeated model IDs; retaining the first definition",
        );
      }
      const fetchedAt = new Date().toISOString();
      setEntry({
        ...base,
        defaultModeId:
          catalog.defaultModeId === undefined ? definition.defaultModeId : catalog.defaultModeId,
        status: "ready",
        enabled: true,
        models,
        modes: catalog.modes,
        fetchedAt,
      });
      if (persistedCacheKey) {
        this.persistCatalog({
          provider,
          persistedCacheKey,
          fetchedAt,
          binaryFingerprint,
          rawCatalog,
        });
      }
    } catch (error) {
      const emitted = setEntry({
        ...base,
        status: "error",
        enabled: true,
        error: toErrorMessage(error),
      });
      if (emitted) {
        this.logger.warn(
          { err: error, provider, cwd: snapshotCwd },
          "Failed to refresh provider snapshot",
        );
      }
    }
  }

  /** Stores the discovered catalogue before config overlays, which apply again on hydration. */
  private persistCatalog(options: {
    provider: AgentProvider;
    persistedCacheKey: string;
    fetchedAt: string;
    binaryFingerprint: string | undefined;
    rawCatalog: ProviderCatalog;
  }): void {
    const { provider, persistedCacheKey, fetchedAt, binaryFingerprint, rawCatalog } = options;
    this.catalogCache?.set(provider, persistedCacheKey, {
      fetchedAt,
      ...(binaryFingerprint ? { binaryFingerprint } : {}),
      catalog: {
        models: normalizeModelCatalog(rawCatalog.models),
        modes: rawCatalog.modes,
        ...(rawCatalog.defaultModeId !== undefined
          ? { defaultModeId: rawCatalog.defaultModeId }
          : {}),
      },
    });
  }

  /** Availability, then the persisted or discovered catalogue of one provider. */
  private async probeCatalog(options: {
    context: ProviderRefreshContext;
    provider: AgentProvider;
    definition: ProviderDefinition;
    client: AgentClient;
    catalogOptions: FetchCatalogOptions;
    readsPersistedCatalog: boolean;
  }): Promise<CatalogProbeOutcome> {
    const { context, provider, definition, client, catalogOptions, readsPersistedCatalog } =
      options;
    const refreshMode = definition.catalogRefresh ?? "background";
    // First, so a provider whose endpoint refuses starts no provider process.
    if (definition.derivedFromProviderId) {
      await context.runActivity("endpoint", () =>
        raceProviderRefreshAbort(context.signal, this.checkEndpoint(provider)),
      );
    }
    const availability = await context.runActivity("availability", () =>
      raceProviderRefreshAbort(
        context.signal,
        client.checkAvailability
          ? client.checkAvailability(context.signal, catalogOptions)
          : client.isAvailable(context.signal, catalogOptions).then(
              (available): AgentClientAvailability => ({
                status: available ? "available" : "unavailable",
              }),
            ),
      ),
    );
    if (availability.status === "unavailable") {
      return { kind: "unavailable" as const };
    }
    if (availability.status === "error") {
      return { kind: "error" as const, message: availability.message };
    }

    const cacheKey =
      this.catalogCache && refreshMode === "on_demand"
        ? await context.runActivity("catalog-cache-key", () =>
            raceProviderRefreshAbort(
              context.signal,
              client.getCatalogCacheKey?.(catalogOptions) ?? Promise.resolve(undefined),
            ),
          )
        : undefined;
    const persistedCacheKey = cacheKey
      ? buildPersistedCatalogKey(cacheKey, definition.configuration?.providerOptions)
      : undefined;
    if (readsPersistedCatalog && this.catalogCache && persistedCacheKey) {
      const persisted = await this.catalogCache.get(provider, persistedCacheKey);
      if (persisted) {
        const currentFingerprint = await context.runActivity("binary-fingerprint", () =>
          raceProviderRefreshAbort(
            context.signal,
            client.getCatalogBinaryFingerprint?.(catalogOptions) ?? Promise.resolve(undefined),
          ),
        );
        const fingerprintMatches =
          !persisted.binaryFingerprint ||
          !currentFingerprint ||
          persisted.binaryFingerprint === currentFingerprint;
        if (fingerprintMatches) {
          return { kind: "hydrated" as const, persisted };
        }
      }
    }

    const discover = async (fetchOptions: FetchCatalogOptions): Promise<SharedCatalogDiscovery> => {
      const rawResult = definition.fetchRawCatalog
        ? await definition.fetchRawCatalog(fetchOptions, client, context)
        : {
            catalog: await definition.fetchCatalog(fetchOptions, client, context),
            discovered: true,
          };
      const persists =
        this.catalogCache !== null &&
        persistedCacheKey !== undefined &&
        rawResult.discovered &&
        rawResult.catalog.incomplete !== true;
      const binaryFingerprint = persists
        ? await context
            .runActivity("binary-fingerprint", () =>
              raceProviderRefreshAbort(
                context.signal,
                client.getCatalogBinaryFingerprint?.(catalogOptions) ?? Promise.resolve(undefined),
              ),
            )
            .catch(() => undefined)
        : undefined;
      return {
        rawCatalog: rawResult.catalog,
        discovered: rawResult.discovered,
        binaryFingerprint,
        persistedCacheKey: persists ? persistedCacheKey : undefined,
      };
    };
    // A manual or background refresh asks the provider itself rather than joining a load.
    if (!persistedCacheKey || !readsPersistedCatalog) {
      return { kind: "fetched" as const, ...(await discover(catalogOptions)) };
    }
    const sharedKey = JSON.stringify([provider, persistedCacheKey]);
    let shared = this.sharedDiscoveries.get(sharedKey);
    if (!shared) {
      // An equal key means the catalogue does not depend on the cwd, so the shared discovery runs
      // where a global one does, whichever snapshot cwd asked first.
      shared = discover({ scope: "global", force: catalogOptions.force }).finally(() => {
        if (this.sharedDiscoveries.get(sharedKey) === shared) {
          this.sharedDiscoveries.delete(sharedKey);
        }
      });
      this.sharedDiscoveries.set(sharedKey, shared);
    }
    return {
      kind: "fetched" as const,
      ...(await raceProviderRefreshAbort(context.signal, shared)),
    };
  }

  private checkEndpoint(provider: AgentProvider): Promise<void> {
    const check = this.checkApiProviderEndpoint;
    if (!check) return Promise.resolve();
    const running = this.endpointChecks.get(provider);
    if (running) return running;
    const pending = check(provider)
      .then(
        () => {
          this.endpointRejected.delete(provider);
          return undefined;
        },
        (error: unknown) => {
          this.endpointRejected.add(provider);
          throw error;
        },
      )
      .finally(() => {
        if (this.endpointChecks.get(provider) === pending) this.endpointChecks.delete(provider);
      });
    this.endpointChecks.set(provider, pending);
    return pending;
  }

  private getProviderLoad(cwdKey: string, provider: AgentProvider): ProviderLoad | undefined {
    return this.providerLoads.get(cwdKey)?.get(provider);
  }

  private setProviderLoad(cwdKey: string, provider: AgentProvider, load: ProviderLoad): void {
    let providerLoads = this.providerLoads.get(cwdKey);
    if (!providerLoads) {
      providerLoads = new Map<AgentProvider, ProviderLoad>();
      this.providerLoads.set(cwdKey, providerLoads);
    }
    providerLoads.set(provider, load);
  }

  private isCurrentProviderLoad(
    cwdKey: string,
    provider: AgentProvider,
    load: ProviderLoad,
  ): boolean {
    return this.providerLoads.get(cwdKey)?.get(provider) === load;
  }

  private emitChange(cwdKey: string): void {
    if (this.destroyed) {
      return;
    }
    const snapshot = this.snapshots.get(cwdKey);
    if (!snapshot) {
      return;
    }
    this.events.emit("change", this.publishEntries(snapshot), cwdKey);
  }

  private getOrCreateSnapshot(cwdKey: string): Map<AgentProvider, ProviderSnapshotEntry> {
    const existing = this.snapshots.get(cwdKey);
    if (existing) {
      return existing;
    }

    const created = this.createLoadingEntries();
    this.snapshots.set(cwdKey, created);
    return created;
  }

  private resetSnapshotToLoading(
    cwdKey: string,
    providers?: AgentProvider[],
    options: { preserveExisting?: boolean } = {},
  ): Map<AgentProvider, ProviderSnapshotEntry> {
    const snapshot = this.getOrCreateSnapshot(cwdKey);
    const loadingEntries = this.createLoadingEntries();
    const preserveExisting = options.preserveExisting ?? true;

    if (!providers) {
      snapshot.clear();
      for (const [provider, entry] of loadingEntries) {
        snapshot.set(provider, entry);
      }
      return snapshot;
    }

    for (const provider of providers) {
      const loadingEntry = loadingEntries.get(provider);
      if (!loadingEntry) continue;
      const existing = snapshot.get(provider);
      snapshot.set(provider, {
        ...loadingEntry,
        ...(preserveExisting
          ? {
              models: existing?.models,
              modes: existing?.modes,
              fetchedAt: existing?.fetchedAt,
            }
          : {}),
      });
    }
    return snapshot;
  }

  private updateRefreshProviders(): void {
    this.refreshSchedule?.setProviders(this.getBackgroundRefreshProviderIds());
  }

  /** On-demand providers (ACP agents) are probed only when asked, never on the timer. */
  private getBackgroundRefreshProviderIds(): AgentProvider[] {
    return this.getProviderIds().filter((provider) => {
      const definition = this.providerRegistry[provider];
      return definition.enabled && (definition.catalogRefresh ?? "background") === "background";
    });
  }

  private async refreshInBackground(provider: AgentProvider): Promise<void> {
    if (this.endpointRejected.has(provider)) return;
    const workspaces = await this.pruneMissingWorkspaceTargets();
    const targets = new Set([GLOBAL_PROVIDER_SNAPSHOT_KEY, ...workspaces]);
    await Promise.all(
      [...targets].map((snapshotCwd) => {
        const running = this.getProviderLoad(snapshotCwd, provider);
        if (running) return running.promise;
        const target =
          snapshotCwd === GLOBAL_PROVIDER_SNAPSHOT_KEY
            ? createGlobalSnapshotTarget()
            : createWorkspaceSnapshotTarget(snapshotCwd);
        return this.loadProvider({
          ...target,
          provider,
          providers: [provider],
          force: true,
          background: true,
        });
      }),
    );
  }

  /**
   * Forgets workspace targets whose directory is gone (archived or deleted worktrees) and returns
   * the rest (Paseo #11646). Probing a missing cwd can only run into the provider's ready timeout,
   * and those probes share each provider's discovery limit with the agents being created. A
   * client that asks about the cwd again registers it again. A missing target with a load in
   * flight is left alone, neither forgotten nor probed again, so its reader gets its own result.
   */
  private async pruneMissingWorkspaceTargets(): Promise<string[]> {
    const cwds = [...this.snapshots.keys()].filter((cwd) => !isGlobalProviderSnapshotKey(cwd));
    const missing = await Promise.all(cwds.map((cwd) => this.directoryIsMissing(cwd)));
    const live: string[] = [];
    cwds.forEach((cwd, index) => {
      if (!missing[index]) {
        live.push(cwd);
        return;
      }
      if (this.providerLoads.get(cwd)?.size) return;
      this.snapshots.delete(cwd);
    });
    return live;
  }

  private directoryIsMissing(cwd: string): Promise<boolean> {
    let check = this.directoryChecks.get(cwd);
    if (!check) {
      check = this.statWorkspaceDirectory(cwd).then(
        () => false,
        (error: NodeJS.ErrnoException) =>
          // Anything else (permissions, I/O) leaves the decision to the provider's own probe.
          error.code === "ENOENT" || error.code === "ENOTDIR",
      );
      this.directoryChecks.set(cwd, check);
      void check.finally(() => this.directoryChecks.delete(cwd));
    }
    // A check that doesn't answer in time counts as present, like other uncertain errors.
    return withTimeout(
      check,
      WORKSPACE_DIRECTORY_CHECK_TIMEOUT_MS,
      `Timed out checking workspace directory ${cwd}`,
    ).catch(() => false);
  }

  private getProviderIds(): AgentProvider[] {
    return Object.keys(this.providerRegistry);
  }

  private resolveRefreshProviders(providers?: AgentProvider[]): AgentProvider[] | undefined {
    if (!providers || providers.length === 0) {
      return undefined;
    }

    const providerIds = new Set(this.getProviderIds());
    return Array.from(new Set(providers)).filter((provider) => providerIds.has(provider));
  }
}

export function resolveSnapshotCwd(cwd?: string | null): string {
  const trimmed = cwd?.trim();
  if (!trimmed) {
    return homedir();
  }
  let expanded =
    trimmed === "~" || trimmed.startsWith("~/") ? `${homedir()}${trimmed.slice(1)}` : trimmed;
  if (process.platform === "win32" && /^[A-Za-z]:$/.test(expanded)) {
    expanded = `${expanded}\\`;
  }
  let resolved = resolve(expanded);
  if (process.platform === "win32" && /^[A-Za-z]:$/.test(resolved)) {
    resolved = `${resolved}\\`;
  }
  return resolved;
}

function resolveProviderSnapshotTarget(cwd?: string | null): ProviderSnapshotTarget {
  const trimmed = cwd?.trim();
  if (!trimmed) {
    return createGlobalSnapshotTarget();
  }
  return createWorkspaceSnapshotTarget(resolveSnapshotCwd(trimmed));
}

function createGlobalSnapshotTarget(): ProviderSnapshotTarget {
  return {
    snapshotCwd: GLOBAL_PROVIDER_SNAPSHOT_KEY,
    catalogScope: { scope: "global" },
  };
}

function createWorkspaceSnapshotTarget(cwd: string): ProviderSnapshotTarget {
  const snapshotCwd = resolveSnapshotCwd(cwd);
  return {
    snapshotCwd,
    catalogScope: { scope: "workspace", cwd: snapshotCwd },
  };
}

type CatalogProbeOutcome =
  | { kind: "unavailable" }
  | { kind: "error"; message: string }
  | { kind: "hydrated"; persisted: PersistedProviderCatalogEntry }
  | ({ kind: "fetched" } & SharedCatalogDiscovery);

interface SharedCatalogDiscovery {
  rawCatalog: ProviderCatalog;
  discovered: boolean;
  binaryFingerprint: string | undefined;
  persistedCacheKey: string | undefined;
}

function buildPersistedCatalogKey(
  cacheKey: string,
  providerOptions: ProviderOptions | undefined,
): string {
  if (!providerOptions || Object.keys(providerOptions).length === 0) {
    return cacheKey;
  }
  return JSON.stringify([cacheKey, canonicalizeForCacheKey(providerOptions)]);
}

function canonicalizeForCacheKey(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeForCacheKey(item));
  }
  if (value && typeof value === "object") {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const entry = (value as Record<string, unknown>)[key];
      if (entry !== undefined) {
        sorted[key] = canonicalizeForCacheKey(entry);
      }
    }
    return sorted;
  }
  return value;
}

function createFetchCatalogOptions(
  scope: ProviderCatalogScope,
  force: boolean,
): FetchCatalogOptions {
  return scope.scope === "global"
    ? { scope: "global", force }
    : { scope: "workspace", cwd: scope.cwd, force };
}

export function isGlobalProviderSnapshotKey(cwd: string): boolean {
  return cwd === GLOBAL_PROVIDER_SNAPSHOT_KEY;
}

function withoutShownModels(override: ProviderOverride | undefined): ProviderOverride | undefined {
  if (!override || override.shownModels === undefined) return override;
  const { shownModels: _shownModels, ...rest } = override;
  return rest;
}

function collectShownModels(
  overrides: Record<string, ProviderOverride> | undefined,
): Map<AgentProvider, readonly string[]> {
  const shownModels = new Map<AgentProvider, readonly string[]>();
  for (const [provider, override] of Object.entries(overrides ?? {})) {
    const unique = [...new Set(override.shownModels ?? [])];
    if (unique.length > 0) shownModels.set(provider, unique);
  }
  return shownModels;
}

function entriesToArray(
  entries: Map<AgentProvider, ProviderSnapshotEntry>,
): ProviderSnapshotEntry[] {
  return Array.from(entries.values(), cloneEntry);
}

function cloneEntry(entry: ProviderSnapshotEntry): ProviderSnapshotEntry {
  return {
    ...entry,
    models: entry.models?.map((model) => ({ ...model })),
    modes: entry.modes?.map((mode) => ({ ...mode })),
  };
}

function toErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }
  if (typeof error === "string" && error) {
    return error;
  }
  return "Unknown error";
}

function formatProviderStatus(entry: ProviderSnapshotEntry): string {
  if (entry.status === "ready") return "Ready";
  if (entry.status === "error") return `Error: ${entry.error ?? "Unknown error"}`;
  if (entry.status === "unavailable") return "Unavailable";
  return "Loading";
}

/** Snapshot entries name launch-wrap support only when the provider has it; absent means unsupported. */
function launchWrapEntry(definition: Pick<ProviderDefinition, "supportsLaunchWrap"> | undefined): {
  launchWrap?: true;
} {
  return definition?.supportsLaunchWrap ? { launchWrap: true } : {};
}
