import type { Logger } from "pino";
import type { AgentCapabilityFlags, AgentClient } from "./agent-sdk-types.js";
import type { ProviderRuntimeSettings } from "./provider-launch-config.js";
import {
  createLazyAgentClient,
  type LazyAgentClientMethod,
  type LazyAgentClientSurface,
} from "./lazy-agent-client.js";
import type { ProviderClientFactoryOptions } from "./provider-registry.js";
import { resolveConfiguredClaudeModel } from "./providers/claude/models.js";
import {
  isACPCreateConfigUnattended,
  resolveACPCreateConfig,
} from "./providers/acp-create-config.js";
import { isCodexCreateConfigUnattended } from "./providers/codex-create-config.js";
import {
  isOpenCodeCreateConfigUnattended,
  resolveOpenCodeCreateConfig,
} from "./providers/opencode-create-config.js";

// Spec 47.1 (B1/B8): each built-in client class is imported by its `load`, so a provider that is
// disabled or never used costs no daemon memory (11.4 MB of heap with every class loaded). The
// surfaces are what the registry needs before that; lazy-agent-client.test.ts checks each one
// against the real client.

export type ProviderClientFactory = (
  logger: Logger,
  runtimeSettings?: ProviderRuntimeSettings,
  options?: ProviderClientFactoryOptions,
) => AgentClient;

interface BuiltinProviderClient {
  surface: (options: ProviderClientFactoryOptions | undefined) => LazyAgentClientSurface;
  load: () => Promise<ProviderClientFactory>;
}

export interface AcpProviderClientOptions {
  logger: Logger;
  command: [string, ...string[]];
  env?: Record<string, string>;
  providerId: string;
  label: string;
}

type AcpProviderClientFactory = (options: AcpProviderClientOptions) => AgentClient;

const CORE_CAPABILITIES = {
  supportsStreaming: true,
  supportsSessionPersistence: true,
  supportsSessionListing: true,
  supportsDynamicModes: true,
  supportsMcpServers: true,
  supportsReasoningStream: true,
  supportsToolInvocations: true,
  supportsRewindConversation: false,
  supportsRewindFiles: false,
  supportsRewindBoth: false,
} satisfies AgentCapabilityFlags;

const SESSION_IMPORT: LazyAgentClientMethod[] = ["listImportableSessions", "importSession"];

const ACP_SURFACE = (provider: string): LazyAgentClientSurface => ({
  provider,
  capabilities: CORE_CAPABILITIES,
  catalogRefresh: "on_demand",
  methods: [
    "getCatalogCacheKey",
    "getCatalogBinaryFingerprint",
    "listControls",
    ...SESSION_IMPORT,
    "getDiagnostic",
  ],
  resolveCreateConfig: resolveACPCreateConfig,
  isCreateConfigUnattended: isACPCreateConfigUnattended,
});

const CLI_INSTALLATION_METHODS = ["inspect", "checkForUpdates", "update"] as const;

function getCursorACPCommand(
  runtimeSettings: ProviderRuntimeSettings | undefined,
): [string, ...string[]] {
  const argv = runtimeSettings?.command?.mode === "replace" ? runtimeSettings.command.argv : [];
  const [command, ...args] = argv;
  return command === undefined ? ["cursor-agent", "acp"] : [command, ...args];
}

export const BUILTIN_PROVIDER_CLIENTS: Record<string, BuiltinProviderClient> = {
  claude: {
    surface: () => ({
      provider: "claude",
      capabilities: {
        ...CORE_CAPABILITIES,
        supportsRewindConversation: true,
        supportsRewindFiles: true,
        supportsRewindBoth: true,
      },
      methods: [
        "resolveUsageLaunch",
        "resolveDefaultModeId",
        "listControls",
        ...SESSION_IMPORT,
        "getDiagnostic",
      ],
      release: ["shutdown"],
      installation: {
        installUrl: "https://code.claude.com/docs/en/setup#install-claude-code",
        updateUrl: "https://code.claude.com/docs/en/setup#update-claude-code",
        methods: CLI_INSTALLATION_METHODS,
      },
      resolveConfiguredModel: resolveConfiguredClaudeModel,
    }),
    load: async () => {
      const { ClaudeAgentClient } = await import("./providers/claude/agent.js");
      return (logger, runtimeSettings, options) =>
        new ClaudeAgentClient({
          logger,
          runtimeSettings,
          ...(options?.claudeSpawnEnv && options.customProvider
            ? {
                spawnEnvOverlay: () =>
                  options.claudeSpawnEnv?.(options.customProvider?.id ?? "") ??
                  Promise.resolve(null),
              }
            : {}),
        });
    },
  },
  codex: {
    surface: () => ({
      provider: "codex",
      capabilities: {
        ...CORE_CAPABILITIES,
        supportsDynamicModes: false,
        supportsRewindConversation: true,
      },
      methods: [
        "resolveUsageLaunch",
        "resolveDefaultModeId",
        ...SESSION_IMPORT,
        "getDiagnostic",
        "archiveNativeSession",
        "unarchiveNativeSession",
      ],
      installation: {
        installUrl: "https://developers.openai.com/codex/cli",
        updateUrl: "https://developers.openai.com/codex/cli",
        methods: CLI_INSTALLATION_METHODS,
      },
      isCreateConfigUnattended: isCodexCreateConfigUnattended,
    }),
    load: async () => {
      const { CodexAppServerAgentClient } = await import("./providers/codex-app-server-agent.js");
      return (logger, runtimeSettings, options) =>
        new CodexAppServerAgentClient(logger, runtimeSettings, {
          workspaceGitService: options?.workspaceGitService,
          customProvider: options?.customProvider,
        });
    },
  },
  copilot: {
    surface: () => ({
      ...ACP_SURFACE("copilot"),
      installation: {
        installUrl:
          "https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/install-copilot-cli",
        updateUrl:
          "https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-command-reference",
        methods: ["inspect", "update"],
      },
    }),
    load: async () => {
      const { CopilotACPAgentClient } = await import("./providers/copilot-acp-agent.js");
      return (logger, runtimeSettings) => new CopilotACPAgentClient({ logger, runtimeSettings });
    },
  },
  cursor: {
    surface: () => ACP_SURFACE("acp"),
    load: async () => {
      const { CursorACPAgentClient } = await import("./providers/cursor-acp-agent.js");
      return (logger, runtimeSettings) =>
        new CursorACPAgentClient({
          logger,
          command: getCursorACPCommand(runtimeSettings),
          env: runtimeSettings?.env,
        });
    },
  },
  opencode: {
    surface: (options) => ({
      provider: "opencode",
      capabilities: {
        ...CORE_CAPABILITIES,
        supportsRewindBoth: true,
        ...(options?.openCodeBridge ? { supportsNativeJAgentDeskTools: true } : {}),
      },
      methods: [
        "listCommands",
        "listControls",
        ...SESSION_IMPORT,
        "getDiagnostic",
        "archiveNativeSession",
        "unarchiveNativeSession",
      ],
      release: ["shutdown", "retire"],
      installation: { installUrl: "https://opencode.ai/docs/", methods: ["inspect", "update"] },
      resolveCreateConfig: resolveOpenCodeCreateConfig,
      isCreateConfigUnattended: isOpenCodeCreateConfigUnattended,
    }),
    load: async () => {
      const { OpenCodeRuntimeClient } = await import("./providers/opencode/runtime-client.js");
      return (logger, runtimeSettings, options) =>
        new OpenCodeRuntimeClient(logger, runtimeSettings, {
          managedProcesses: options?.managedProcesses,
          bridge: options?.openCodeBridge,
          ...(options?.openCodeProviderInjection && options.customProvider
            ? {
                providerConfigInjection: () =>
                  options.openCodeProviderInjection?.(options.customProvider?.id ?? "") ??
                  Promise.resolve(null),
              }
            : {}),
        });
    },
  },
  pi: {
    surface: () => ({
      provider: "pi",
      capabilities: {
        ...CORE_CAPABILITIES,
        supportsMcpServers: false,
        supportsRewindConversation: true,
      },
      methods: ["listControls", ...SESSION_IMPORT, "getDiagnostic"],
      installation: {
        installUrl: "https://pi.dev/docs/latest/quickstart",
        updateUrl: "https://pi.dev/docs/latest/quickstart",
        methods: CLI_INSTALLATION_METHODS,
      },
    }),
    load: async () => {
      const { PiRpcAgentClient } = await import("./providers/pi/agent.js");
      return (logger, runtimeSettings) => new PiRpcAgentClient({ logger, runtimeSettings });
    },
  },
  omp: {
    surface: () => ({
      provider: "omp",
      capabilities: {
        ...CORE_CAPABILITIES,
        supportsRewindConversation: true,
        supportsNativeJAgentDeskTools: true,
      },
      methods: ["listControls", ...SESSION_IMPORT, "getDiagnostic"],
      installation: {
        installUrl: "https://github.com/can1357/oh-my-pi#install",
        updateUrl: "https://github.com/can1357/oh-my-pi#install",
        methods: CLI_INSTALLATION_METHODS,
      },
    }),
    load: async () => {
      const { OmpAgentClient } = await import("./providers/omp/agent.js");
      return (logger, runtimeSettings, options) =>
        new OmpAgentClient({ logger, runtimeSettings, runtime: options?.ompRuntime });
    },
  },
  mock: {
    surface: () => ({
      provider: "mock",
      capabilities: {
        ...CORE_CAPABILITIES,
        supportsDynamicModes: false,
        supportsMcpServers: false,
        supportsRewindConversation: true,
        supportsRewindFiles: true,
        supportsRewindBoth: true,
      },
      methods: [...SESSION_IMPORT, "getDiagnostic"],
    }),
    load: async () => {
      const { MockLoadTestAgentClient } = await import("./providers/mock-load-test-agent.js");
      return (logger) => new MockLoadTestAgentClient(logger);
    },
  },
  "mock-slow": {
    surface: () => ({
      provider: "mock-slow",
      capabilities: {
        supportsStreaming: false,
        supportsSessionPersistence: false,
        supportsDynamicModes: false,
        supportsMcpServers: false,
        supportsReasoningStream: false,
        supportsToolInvocations: false,
        supportsRewindConversation: false,
        supportsRewindFiles: false,
        supportsRewindBoth: false,
      },
      methods: ["getDiagnostic"],
    }),
    load: async () => {
      const { MockSlowProviderClient } = await import("./providers/mock-slow-provider.js");
      return () => new MockSlowProviderClient();
    },
  },
};

/** User-defined ACP providers (`extends: "acp"`); the id picks a tuned client when there is one. */
export const ACP_PROVIDER_CLIENTS: Record<string, () => Promise<AcpProviderClientFactory>> = {
  cursor: async () => {
    const { CursorACPAgentClient } = await import("./providers/cursor-acp-agent.js");
    return (options) => new CursorACPAgentClient(options);
  },
  kimi: async () => {
    const { KimiACPAgentClient } = await import("./providers/kimi-acp-agent.js");
    return (options) => new KimiACPAgentClient(options);
  },
  kiro: async () => {
    const { KiroACPAgentClient } = await import("./providers/kiro-acp-agent.js");
    return (options) => new KiroACPAgentClient(options);
  },
  traecli: async () => {
    const { TraeACPAgentClient } = await import("./providers/trae-acp-agent.js");
    return (options) => new TraeACPAgentClient(options);
  },
};

export async function loadGenericAcpProviderClient(): Promise<AcpProviderClientFactory> {
  const { GenericACPAgentClient } = await import("./providers/generic-acp-agent.js");
  return (options) => new GenericACPAgentClient(options);
}

export function getBuiltinProviderClientFactory(provider: string): ProviderClientFactory {
  const entry = BUILTIN_PROVIDER_CLIENTS[provider];
  if (!entry) {
    throw new Error(`No provider client factory registered for '${provider}'`);
  }
  return (logger, runtimeSettings, options) =>
    createLazyAgentClient(entry.surface(options), async () =>
      (await entry.load())(logger, runtimeSettings, options),
    );
}

export function createAcpProviderClient(options: AcpProviderClientOptions): AgentClient {
  const load = ACP_PROVIDER_CLIENTS[options.providerId] ?? loadGenericAcpProviderClient;
  return createLazyAgentClient(ACP_SURFACE("acp"), async () => (await load())(options));
}
