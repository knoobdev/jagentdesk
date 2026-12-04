import type {
  AgentCapabilityFlags,
  AgentClient,
  AgentClientInstallation,
  AgentCreateConfigUnattendedInput,
  AgentModelDefinition,
  AgentProvider,
  ResolveAgentCreateConfigInput,
  ResolveAgentCreateConfigResult,
} from "./agent-sdk-types.js";

type ProviderCatalogRefreshMode = NonNullable<AgentClient["catalogRefresh"]>;

/** Optional asynchronous members of `AgentClient`; callers feature-test them with `?.`. */
export type LazyAgentClientMethod =
  | "resolveUsageLaunch"
  | "requireLaunchWrap"
  | "getCatalogCacheKey"
  | "getCatalogBinaryFingerprint"
  | "resolveDefaultModeId"
  | "listCommands"
  | "listControls"
  | "listImportableSessions"
  | "importSession"
  | "checkAvailability"
  | "getDiagnostic"
  | "archiveNativeSession"
  | "unarchiveNativeSession";

/** Members that release what a loaded client holds; on a client never loaded they do nothing. */
export type LazyAgentClientReleaseMethod = "shutdown" | "retire";

export type LazyAgentInstallationMethod = "inspect" | "checkForUpdates" | "update";

/**
 * What a provider client answers without running: its synchronous members and which optional
 * members it has. `lazy-agent-client.test.ts` checks every built-in surface against the real
 * client, so a surface that drifts from its class fails there.
 */
export interface LazyAgentClientSurface {
  provider: AgentProvider;
  capabilities: AgentCapabilityFlags;
  catalogRefresh?: ProviderCatalogRefreshMode;
  methods: readonly LazyAgentClientMethod[];
  release?: readonly LazyAgentClientReleaseMethod[];
  installation?: {
    installUrl?: string;
    updateUrl?: string;
    methods: readonly LazyAgentInstallationMethod[];
  };
  resolveConfiguredModel?: (model: AgentModelDefinition) => AgentModelDefinition;
  resolveCreateConfig?: (input: ResolveAgentCreateConfigInput) => ResolveAgentCreateConfigResult;
  isCreateConfigUnattended?: (input: AgentCreateConfigUnattendedInput) => boolean;
}

type AsyncMember = (...args: never[]) => Promise<unknown>;

const loadedClients = new WeakMap<AgentClient, () => boolean>();

/** True once the client's class has been loaded and constructed (tests, diagnostics). */
export function isLazyAgentClientLoaded(client: AgentClient): boolean {
  return loadedClients.get(client)?.() ?? true;
}

/**
 * Spec 47.1: a provider's client class (and everything it imports) loads with the first call
 * that needs the provider to run: a session, a catalogue, an availability check, an install.
 * Until then the registry answers from `surface`, so a disabled or unused provider never loads.
 */
export function createLazyAgentClient(
  surface: LazyAgentClientSurface,
  load: () => Promise<AgentClient>,
): AgentClient {
  let pending: Promise<AgentClient> | null = null;
  let loaded: AgentClient | null = null;
  const real = (): Promise<AgentClient> => {
    pending ??= load().then(
      (client) => {
        loaded = client;
        return client;
      },
      (error: unknown) => {
        pending = null;
        throw error;
      },
    );
    return pending;
  };

  function forward<K extends LazyAgentClientMethod>(name: K): NonNullable<AgentClient[K]> {
    const call = async (...args: unknown[]): Promise<unknown> => {
      const client = await real();
      const member = client[name] as ((...memberArgs: unknown[]) => unknown) | undefined;
      // Same answer as `client[name]?.(...)` on the loaded client.
      return await member?.apply(client, args);
    };
    // The surface test proves the member exists on the real client with this signature.
    return call as unknown as NonNullable<AgentClient[K]>;
  }

  function release(name: LazyAgentClientReleaseMethod): () => Promise<void> {
    return async () => {
      if (!pending) return;
      const client = await pending.catch(() => null);
      await client?.[name]?.();
    };
  }

  const client: AgentClient = {
    provider: surface.provider,
    capabilities: surface.capabilities,
    createSession: async (...args) => await (await real()).createSession(...args),
    resumeSession: async (...args) => await (await real()).resumeSession(...args),
    fetchCatalog: async (...args) => await (await real()).fetchCatalog(...args),
    isAvailable: async (...args) => await (await real()).isAvailable(...args),
  };
  const members = client as unknown as Record<string, unknown>;
  if (surface.catalogRefresh) members.catalogRefresh = surface.catalogRefresh;
  for (const name of surface.methods) members[name] = forward(name);
  for (const name of surface.release ?? []) members[name] = release(name);
  if (surface.resolveConfiguredModel)
    client.resolveConfiguredModel = surface.resolveConfiguredModel;
  if (surface.resolveCreateConfig) client.resolveCreateConfig = surface.resolveCreateConfig;
  if (surface.isCreateConfigUnattended) {
    client.isCreateConfigUnattended = surface.isCreateConfigUnattended;
  }
  if (surface.installation) {
    members.installation = createLazyInstallation(surface.installation, real);
  }
  loadedClients.set(client, () => loaded !== null);
  return client;
}

function createLazyInstallation(
  surface: NonNullable<LazyAgentClientSurface["installation"]>,
  real: () => Promise<AgentClient>,
): AgentClientInstallation {
  const installation: AgentClientInstallation = {};
  if (surface.installUrl !== undefined) installation.installUrl = surface.installUrl;
  if (surface.updateUrl !== undefined) installation.updateUrl = surface.updateUrl;
  const members = installation as Record<string, AsyncMember>;
  for (const name of surface.methods) {
    members[name] = async (...args: never[]) => {
      const target = (await real()).installation;
      const member = target?.[name] as AsyncMember | undefined;
      return await member?.apply(target, args);
    };
  }
  return installation;
}
