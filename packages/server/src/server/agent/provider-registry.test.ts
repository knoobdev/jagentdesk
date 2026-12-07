import { beforeEach, describe, expect, test, vi } from "vitest";

import { createTestLogger } from "../../test-utils/test-logger.js";
import type {
  AgentClient,
  AgentModelDefinition,
  AgentMode,
  AgentSessionConfig,
  ProviderCatalog,
} from "./agent-sdk-types.js";

const mockState = vi.hoisted(() => {
  interface ConstructorEntry {
    runtimeSettings?: unknown;

    commandsRpcType?: unknown;
  }

  return {
    constructorArgs: {
      claude: [] as ConstructorEntry[],
      codex: [] as ConstructorEntry[],
      copilot: [] as ConstructorEntry[],
      cursor: [] as Array<{
        command: string[];
        env?: Record<string, string>;
      }>,
      trae: [] as Array<{
        command: string[];
        env?: Record<string, string>;
      }>,
      pi: [] as ConstructorEntry[],
      genericAcp: [] as Array<{
        command: string[];
        env?: Record<string, string>;
        providerId?: string;
        label?: string;
      }>,
    },
    isCommandAvailable: vi.fn(async (_command: string) => false),
    runtimeModels: new Map<string, AgentModelDefinition[]>(),
    cursorListFeaturesConfigs: [] as AgentSessionConfig[],
    codexNativeArchiveCalls: [] as Array<{ state: "archive" | "restore"; handle: unknown }>,
    reset() {
      this.constructorArgs.claude = [];
      this.constructorArgs.codex = [];
      this.constructorArgs.copilot = [];
      this.constructorArgs.cursor = [];
      this.constructorArgs.trae = [];
      this.constructorArgs.pi = [];
      this.constructorArgs.genericAcp = [];
      this.isCommandAvailable.mockReset();
      this.isCommandAvailable.mockImplementation(async (_command: string) => false);
      this.runtimeModels.clear();
      this.cursorListFeaturesConfigs = [];
      this.codexNativeArchiveCalls = [];
    },
  };
});

vi.mock("../../executable-resolution/executable-resolution.js", () => ({
  isCommandAvailable: mockState.isCommandAvailable,
}));

vi.mock("./providers/claude/agent.js", () => ({
  ClaudeAgentClient: class ClaudeAgentClient {
    readonly capabilities = {
      supportsStreaming: true,
      supportsSessionPersistence: true,
      supportsDynamicModes: true,
      supportsMcpServers: true,
      supportsReasoningStream: true,
      supportsToolInvocations: true,
    };
    readonly provider = "claude";
    readonly runtimeSettings?: unknown;

    constructor(options: { runtimeSettings?: unknown }) {
      this.runtimeSettings = options.runtimeSettings;
      mockState.constructorArgs.claude.push({
        runtimeSettings: options.runtimeSettings,
      });
    }

    async createSession(): Promise<never> {
      throw new Error("not implemented");
    }

    async resumeSession(): Promise<never> {
      throw new Error("not implemented");
    }

    async fetchCatalog(): Promise<ProviderCatalog> {
      return {
        models: mockState.runtimeModels.get(this.provider) ?? [],
        modes: [],
      };
    }

    async isAvailable(): Promise<boolean> {
      const command: { mode?: string; argv?: string[] } | undefined =
        typeof this.runtimeSettings === "object" && this.runtimeSettings !== null
          ? Reflect.get(this.runtimeSettings, "command")
          : undefined;
      if (command?.mode === "replace") {
        const { isCommandAvailable } =
          await import("../../executable-resolution/executable-resolution.js");
        return await isCommandAvailable(command.argv?.[0] ?? "");
      }
      return true;
    }
  },
}));

// The mocked Claude client above has no model resolution; the registry takes Claude's from here
// without loading the client (provider-clients.ts).
vi.mock("./providers/claude/models.js", () => ({
  resolveConfiguredClaudeModel: (model: unknown) => model,
}));

vi.mock("./providers/codex-app-server-agent.js", () => ({
  CodexAppServerAgentClient: class CodexAppServerAgentClient {
    readonly capabilities = {
      supportsStreaming: true,
      supportsSessionPersistence: true,
      supportsDynamicModes: true,
      supportsMcpServers: true,
      supportsReasoningStream: true,
      supportsToolInvocations: true,
    };
    readonly provider = "codex";
    readonly runtimeSettings?: unknown;

    constructor(_logger: unknown, runtimeSettings?: unknown) {
      this.runtimeSettings = runtimeSettings;
      mockState.constructorArgs.codex.push({ runtimeSettings });
    }

    async createSession(): Promise<never> {
      throw new Error("not implemented");
    }

    async resumeSession(): Promise<never> {
      throw new Error("not implemented");
    }

    async fetchCatalog(): Promise<ProviderCatalog> {
      return {
        models: mockState.runtimeModels.get(this.provider) ?? [],
        modes: [],
      };
    }

    async archiveNativeSession(handle: unknown): Promise<void> {
      mockState.codexNativeArchiveCalls.push({ state: "archive", handle });
    }

    async unarchiveNativeSession(handle: unknown): Promise<void> {
      mockState.codexNativeArchiveCalls.push({ state: "restore", handle });
    }

    async isAvailable(): Promise<boolean> {
      const command: { mode?: string; argv?: string[] } | undefined =
        typeof this.runtimeSettings === "object" && this.runtimeSettings !== null
          ? Reflect.get(this.runtimeSettings, "command")
          : undefined;
      if (command?.mode === "replace") {
        const { isCommandAvailable } =
          await import("../../executable-resolution/executable-resolution.js");
        return await isCommandAvailable(command.argv?.[0] ?? "");
      }
      return true;
    }
  },
}));

vi.mock("./providers/copilot-acp-agent.js", () => ({
  CopilotACPAgentClient: class CopilotACPAgentClient {
    readonly capabilities = {
      supportsStreaming: true,
      supportsSessionPersistence: true,
      supportsDynamicModes: true,
      supportsMcpServers: true,
      supportsReasoningStream: true,
      supportsToolInvocations: true,
    };
    readonly provider = "copilot";
    readonly runtimeSettings?: unknown;

    constructor(options: { runtimeSettings?: unknown }) {
      this.runtimeSettings = options.runtimeSettings;
      mockState.constructorArgs.copilot.push({
        runtimeSettings: options.runtimeSettings,
      });
    }

    async createSession(): Promise<never> {
      throw new Error("not implemented");
    }

    async resumeSession(): Promise<never> {
      throw new Error("not implemented");
    }

    async fetchCatalog(): Promise<ProviderCatalog> {
      return {
        models: mockState.runtimeModels.get(this.provider) ?? [],
        modes: [],
      };
    }

    async isAvailable(): Promise<boolean> {
      const command: { mode?: string; argv?: string[] } | undefined =
        typeof this.runtimeSettings === "object" && this.runtimeSettings !== null
          ? Reflect.get(this.runtimeSettings, "command")
          : undefined;
      if (command?.mode === "replace") {
        const { isCommandAvailable } =
          await import("../../executable-resolution/executable-resolution.js");
        return await isCommandAvailable(command.argv?.[0] ?? "");
      }
      return true;
    }
  },
}));

vi.mock("./providers/pi/agent.js", () => ({
  PiRpcAgentClient: class PiRpcAgentClient {
    readonly capabilities = {
      supportsStreaming: true,
      supportsSessionPersistence: true,
      supportsDynamicModes: true,
      supportsMcpServers: true,
      supportsReasoningStream: true,
      supportsToolInvocations: true,
    };
    readonly provider = "pi";
    readonly runtimeSettings?: unknown;

    constructor(options: {
      runtimeSettings?: unknown;

      commandsRpcType?: unknown;
    }) {
      this.runtimeSettings = options.runtimeSettings;
      const entry: ConstructorEntry = {
        runtimeSettings: options.runtimeSettings,
      };
      if (options.commandsRpcType !== undefined) {
        entry.commandsRpcType = options.commandsRpcType;
      }
      mockState.constructorArgs.pi.push(entry);
    }

    async createSession(): Promise<never> {
      throw new Error("not implemented");
    }

    async resumeSession(): Promise<never> {
      throw new Error("not implemented");
    }

    async fetchCatalog(): Promise<ProviderCatalog> {
      return {
        models: mockState.runtimeModels.get(this.provider) ?? [],
        modes: [],
      };
    }

    async isAvailable(): Promise<boolean> {
      return true;
    }
  },
}));

vi.mock("./providers/generic-acp-agent.js", () => ({
  GenericACPAgentClient: class GenericACPAgentClient {
    capabilities = {
      supportsStreaming: true,
      supportsSessionPersistence: true,
      supportsDynamicModes: true,
      supportsMcpServers: true,
      supportsReasoningStream: true,
      supportsToolInvocations: true,
    };
    readonly provider = "acp";
    readonly runtimeSettings?: unknown;

    constructor(options: {
      command: string[];
      env?: Record<string, string>;
      providerId?: string;
      label?: string;
    }) {
      this.runtimeSettings = {
        command: {
          mode: "replace",
          argv: options.command,
        },
        env: options.env,
      };
      mockState.constructorArgs.genericAcp.push({
        command: options.command,
        env: options.env,
        providerId: options.providerId,
        label: options.label,
      });
    }

    async createSession(): Promise<never> {
      throw new Error("not implemented");
    }

    async resumeSession(): Promise<never> {
      throw new Error("not implemented");
    }

    async fetchCatalog(): Promise<ProviderCatalog> {
      return {
        models: mockState.runtimeModels.get(this.provider) ?? [],
        modes: [],
      };
    }

    async isAvailable(): Promise<boolean> {
      return true;
    }
  },
}));

vi.mock("./providers/cursor-acp-agent.js", () => ({
  CursorACPAgentClient: class CursorACPAgentClient {
    readonly capabilities = {
      supportsStreaming: true,
      supportsSessionPersistence: true,
      supportsDynamicModes: true,
      supportsMcpServers: true,
      supportsReasoningStream: true,
      supportsToolInvocations: true,
    };
    readonly provider = "acp";
    readonly runtimeSettings?: unknown;

    constructor(options: { command: string[]; env?: Record<string, string> }) {
      this.runtimeSettings = {
        command: {
          mode: "replace",
          argv: options.command,
        },
        env: options.env,
      };
      mockState.constructorArgs.cursor.push({
        command: options.command,
        env: options.env,
      });
    }

    async createSession(): Promise<never> {
      throw new Error("not implemented");
    }

    async resumeSession(): Promise<never> {
      throw new Error("not implemented");
    }

    async fetchCatalog(): Promise<ProviderCatalog> {
      return {
        models: mockState.runtimeModels.get(this.provider) ?? [],
        modes: [],
      };
    }

    async isAvailable(): Promise<boolean> {
      return true;
    }

    async listControls(config: AgentSessionConfig) {
      mockState.cursorListFeaturesConfigs.push(config);
      return {
        controls: [
          {
            type: "select",
            key: "fast",
            label: "Fast",
            choices: [{ value: "false", label: "Off" }],
          },
        ],
        options: { fast: "false" },
      };
    }
  },
}));

vi.mock("./providers/trae-acp-agent.js", () => ({
  TraeACPAgentClient: class TraeACPAgentClient {
    readonly capabilities = {
      supportsStreaming: true,
      supportsSessionPersistence: true,
      supportsDynamicModes: true,
      supportsMcpServers: true,
      supportsReasoningStream: true,
      supportsToolInvocations: true,
    };
    readonly provider = "acp";
    readonly runtimeSettings?: unknown;

    constructor(options: { command: string[]; env?: Record<string, string> }) {
      this.runtimeSettings = {
        command: {
          mode: "replace",
          argv: options.command,
        },
        env: options.env,
      };
      mockState.constructorArgs.trae.push({
        command: options.command,
        env: options.env,
      });
    }

    async createSession(): Promise<never> {
      throw new Error("not implemented");
    }

    async resumeSession(): Promise<never> {
      throw new Error("not implemented");
    }

    async fetchCatalog(): Promise<ProviderCatalog> {
      return {
        models: mockState.runtimeModels.get(this.provider) ?? [],
        modes: [],
      };
    }

    async isAvailable(): Promise<boolean> {
      return true;
    }
  },
}));

import {
  AGENT_PROVIDER_DEFINITIONS,
  buildProviderRegistry,
  createAllClients,
  type ProviderDefinition,
} from "./provider-registry.js";
import { DEV_AGENT_PROVIDER_DEFINITIONS } from "@jagentdesk/protocol/provider-manifest";
import { FakeOmp } from "./providers/omp/test-utils/fake-omp.js";

const logger = createTestLogger();

beforeEach(() => {
  mockState.reset();
});

test("builds registry with no overrides — same as built-in count", () => {
  const registry = buildProviderRegistry(logger);

  expect(Object.keys(registry)).toHaveLength(AGENT_PROVIDER_DEFINITIONS.length);
});

test("includes mock provider only for development builds", () => {
  expect(buildProviderRegistry(logger).mock).toBeUndefined();
  expect(buildProviderRegistry(logger, { isDev: false }).mock).toBeUndefined();

  const registry = buildProviderRegistry(logger, { isDev: true });

  expect(registry.mock).toMatchObject({
    id: "mock",
    label: "Mock Load Test",
    defaultModeId: "load-test",
  });
});

test("a production registry can never create a dev-only provider", () => {
  for (const options of [undefined, { isDev: false }]) {
    const registry = buildProviderRegistry(logger, options);
    for (const definition of DEV_AGENT_PROVIDER_DEFINITIONS) {
      expect(registry[definition.id]).toBeUndefined();
    }
    expect(Object.keys(registry).sort()).toEqual(
      AGENT_PROVIDER_DEFINITIONS.map((definition) => definition.id).sort(),
    );
  }
  // The dev list is not empty, so the assertions above check something.
  expect(DEV_AGENT_PROVIDER_DEFINITIONS.map((definition) => definition.id)).toEqual([
    "mock",
    "mock-slow",
  ]);
});

/** Provider classes load with the first call that runs the provider (provider-clients.ts). */
async function startProvider(registry: Record<string, ProviderDefinition>, provider: string) {
  const client = registry[provider]!.createClient(logger);
  await client.isAvailable();
  return client;
}

test("built-in override applies command", async () => {
  const registry = buildProviderRegistry(logger, {
    providerOverrides: {
      claude: {
        command: ["/opt/custom-claude", "--verbose"],
      },
    },
  });
  await startProvider(registry, "claude");

  expect(mockState.constructorArgs.claude[0]).toEqual({
    runtimeSettings: {
      command: {
        mode: "replace",
        argv: ["/opt/custom-claude", "--verbose"],
      },
      env: undefined,
    },
  });
});

test("built-in override applies env", async () => {
  const registry = buildProviderRegistry(logger, {
    providerOverrides: {
      claude: {
        env: {
          CLAUDE_CONFIG_DIR: "/tmp/claude",
        },
      },
    },
  });
  await startProvider(registry, "claude");

  expect(mockState.constructorArgs.claude[0]).toEqual({
    runtimeSettings: {
      command: undefined,
      env: {
        CLAUDE_CONFIG_DIR: "/tmp/claude",
      },
    },
  });
});

test("OMP is a disabled built-in backed by the real OMP adapter", async () => {
  const omp = new FakeOmp();
  const registry = buildProviderRegistry(logger, { ompRuntime: omp });

  expect(registry.omp).toMatchObject({
    id: "omp",
    label: "Oh My Pi",
    enabled: false,
    derivedFromProviderId: null,
  });
  const client = registry.omp.createClient(logger);
  expect(client.provider).toBe("omp");
  const session = await client.createSession({ provider: "omp", cwd: "/tmp/registry-omp" });
  expect(omp.recordedLaunches).toEqual([
    expect.objectContaining({
      cwd: "/tmp/registry-omp",
      protocolMode: "rpc-ui",
      argv: ["omp", "--mode", "rpc-ui", "--approval-mode", "yolo"],
    }),
  ]);
  await session.close();
});

test("OMP can be enabled without custom provider boilerplate", () => {
  const registry = buildProviderRegistry(logger, {
    providerOverrides: {
      omp: { enabled: true },
    },
  });

  expect(registry.omp.enabled).toBe(true);
});

test("new provider extending claude appears in registry", () => {
  const registry = buildProviderRegistry(logger, {
    providerOverrides: {
      zai: {
        extends: "claude",
        label: "ZAI",
        description: "Claude with ZAI defaults",
      },
    },
  });

  expect(registry.zai).toBeDefined();
  expect(registry.zai.label).toBe("ZAI");
  expect(registry.zai.description).toBe("Claude with ZAI defaults");
  expect(registry.zai.createClient(logger).provider).toBe("zai");
});

describe("api providers (spec 34)", () => {
  const openCodeBaseModeIds = AGENT_PROVIDER_DEFINITIONS.find(
    (definition) => definition.id === "opencode",
  )?.modes.map((mode) => mode.id);

  test("openai models are exposed in the OpenCode provider/model form with variants intact", async () => {
    const registry = buildProviderRegistry(logger, {
      providerOverrides: {
        "local-qwen": {
          api: { protocol: "openai", baseUrl: "http://127.0.0.1:11434" },
          label: "Local Qwen",
          models: [
            {
              id: "qwen2.5:3b",
              label: "Qwen 2.5 3B",
              thinkingOptions: [{ id: "think", label: "think" }],
            },
          ],
        },
      },
    });

    const catalog = await registry["local-qwen"].fetchCatalog({
      scope: "workspace",
      cwd: "/tmp/registry-api",
      force: false,
    });

    // The injected OpenCode config keys the provider by the JAgentDesk provider
    // id, so the composer/createAgent model id must be "<providerId>/<modelId>".
    expect(catalog.models).toHaveLength(1);
    expect(catalog.models[0]?.id).toBe("local-qwen/qwen2.5:3b");
    expect(catalog.models[0]?.label).toBe("Qwen 2.5 3B");
    // A thinking option id is the OpenCode variant id of the declared model.
    expect(catalog.models[0]?.thinkingOptions?.map((option) => option.id)).toEqual(["think"]);
    // Static base modes: declared models replace runtime discovery entirely.
    expect(catalog.modes.map((mode) => mode.id)).toEqual(openCodeBaseModeIds);
  });

  test("anthropic models keep their verbatim model id (spec 34.3)", async () => {
    const registry = buildProviderRegistry(logger, {
      providerOverrides: {
        "remote-anthropic": {
          api: { protocol: "anthropic", baseUrl: "http://127.0.0.1:1" },
          label: "Remote Anthropic",
          models: [{ id: "m1", label: "M1" }],
        },
      },
    });

    const catalog = await registry["remote-anthropic"].fetchCatalog({
      scope: "workspace",
      cwd: "/tmp/registry-api",
      force: false,
    });

    expect(catalog.models.map((model) => model.id)).toEqual(["m1"]);
  });

  test("the snapshot description is the api provider's own, never the base provider's", () => {
    const registry = buildProviderRegistry(logger, {
      providerOverrides: {
        "local-qwen": {
          api: { protocol: "openai", baseUrl: "http://127.0.0.1:11434" },
          label: "Local Qwen",
        },
        "local-qwen-doc": {
          api: { protocol: "openai", baseUrl: "http://127.0.0.1:11434" },
          label: "Local Qwen Doc",
          description: "Runs on my box",
        },
      },
    });

    expect(registry["local-qwen"].description).toBeUndefined();
    expect(registry["local-qwen-doc"].description).toBe("Runs on my box");
  });
});

test("new provider extending codex archives and unarchives its native sessions", async () => {
  const registry = buildProviderRegistry(logger, {
    providerOverrides: { "my-codex": { extends: "codex", label: "My Codex" } },
  });
  const client = registry["my-codex"].createClient(logger);
  const handle = { provider: "my-codex", sessionId: "thread-1", nativeHandle: "thread-1" };

  await client.archiveNativeSession?.(handle);
  await client.unarchiveNativeSession?.(handle);

  expect(mockState.codexNativeArchiveCalls).toEqual([
    { state: "archive", handle: { ...handle, provider: "codex" } },
    { state: "restore", handle: { ...handle, provider: "codex" } },
  ]);
});

test("launch-wrap support comes from the provider contract and follows extends", () => {
  const registry = buildProviderRegistry(logger, {
    isDev: true,
    providerOverrides: {
      "my-claude": { extends: "claude", label: "My Claude" },
      "my-acp": { extends: "acp", label: "My ACP", command: ["my-acp", "--acp"] },
    },
  });

  const support = Object.fromEntries(
    Object.keys(registry).map((id) => [id, registry[id].createClient(logger).supportsLaunchWrap]),
  );
  expect(support).toEqual({
    claude: true,
    codex: true,
    copilot: true,
    opencode: true,
    pi: true,
    omp: true,
    mock: false,
    "mock-slow": false,
    "my-claude": true,
    "my-acp": true,
  });
});

test("built-in OMP override keeps the real OMP adapter enabled and launchable", async () => {
  const omp = new FakeOmp(["custom-omp"]);
  const registry = buildProviderRegistry(logger, {
    ompRuntime: omp,
    providerOverrides: {
      omp: {
        label: "OMP",
        command: ["omp"],
        params: {
          sessionDir: "~/.omp/agent/sessions",
        },
      },
    },
  });

  const client = registry.omp.createClient(logger);
  const session = await client.createSession({ provider: "omp", cwd: "/tmp/registry-override" });
  expect(client.provider).toBe("omp");
  expect(omp.recordedLaunches[0]?.argv).toEqual([
    "custom-omp",
    "--mode",
    "rpc-ui",
    "--approval-mode",
    "yolo",
  ]);
  await session.close();
});

test("new provider extending acp uses GenericACPAgentClient", async () => {
  const registry = buildProviderRegistry(logger, {
    providerOverrides: {
      "my-agent": {
        extends: "acp",
        label: "My Agent",
        command: ["my-agent", "--acp"],
        env: {
          ACP_TOKEN: "secret",
        },
      },
    },
  });

  expect((await startProvider(registry, "my-agent")).provider).toBe("my-agent");
  // One construction: the client that ran. The registry's own model client never loads.
  expect(mockState.constructorArgs.genericAcp).toEqual([
    {
      command: ["my-agent", "--acp"],
      env: {
        ACP_TOKEN: "secret",
      },
      providerId: "my-agent",
      label: "My Agent",
    },
  ]);
});

test("cursor provider extending acp uses CursorACPAgentClient", async () => {
  const registry = buildProviderRegistry(logger, {
    providerOverrides: {
      cursor: {
        extends: "acp",
        label: "Cursor",
        command: ["cursor-agent", "acp"],
        env: {
          CURSOR_AGENT_LOG: "debug",
        },
      },
    },
  });

  expect((await startProvider(registry, "cursor")).provider).toBe("cursor");
  expect(mockState.constructorArgs.cursor).toEqual([
    {
      command: ["cursor-agent", "acp"],
      env: {
        CURSOR_AGENT_LOG: "debug",
      },
    },
  ]);
  expect(mockState.constructorArgs.genericAcp).toEqual([]);
});

test("wrapped cursor client lists ACP features through the inner provider", async () => {
  const registry = buildProviderRegistry(logger, {
    providerOverrides: {
      cursor: {
        extends: "acp",
        label: "Cursor",
        command: ["cursor-agent", "acp"],
      },
    },
  });

  const client = registry.cursor.createClient(logger);

  await expect(
    client.listControls?.({
      provider: "cursor",
      cwd: "/tmp/cursor",
    }),
  ).resolves.toEqual({
    controls: [
      { type: "select", key: "fast", label: "Fast", choices: [{ value: "false", label: "Off" }] },
    ],
    options: { fast: "false" },
  });
  expect(mockState.cursorListFeaturesConfigs).toEqual([
    {
      provider: "acp",
      cwd: "/tmp/cursor",
    },
  ]);
});

test("traecli provider extending acp uses TraeACPAgentClient", async () => {
  const registry = buildProviderRegistry(logger, {
    providerOverrides: {
      traecli: {
        extends: "acp",
        label: "TRAE CLI",
        command: ["traecli", "acp", "serve"],
      },
    },
  });

  expect((await startProvider(registry, "traecli")).provider).toBe("traecli");
  expect(mockState.constructorArgs.trae).toEqual([
    {
      command: ["traecli", "acp", "serve"],
      env: undefined,
    },
  ]);
  expect(mockState.constructorArgs.genericAcp).toEqual([]);
});

test('extends: "acp" without command throws', () => {
  expect(() =>
    buildProviderRegistry(logger, {
      providerOverrides: {
        "my-agent": {
          extends: "acp",
          label: "My Agent",
        },
      },
    }),
  ).toThrowError("ACP provider 'my-agent' requires a command");
});

test("custom provider without label throws", () => {
  expect(() =>
    buildProviderRegistry(logger, {
      providerOverrides: {
        zai: {
          extends: "claude",
        },
      },
    }),
  ).toThrowError("Custom provider 'zai' requires a label");
});

test("enabled: false keeps provider metadata in registry", () => {
  const registry = buildProviderRegistry(logger, {
    providerOverrides: {
      claude: {
        enabled: false,
      },
    },
  });

  expect(registry.claude).toMatchObject({
    id: "claude",
    label: "Claude",
    description: "Anthropic's multi-tool assistant with MCP support, streaming, and deep reasoning",
    defaultModeId: "auto",
    enabled: false,
  });
  expect(registry.claude.modes).toEqual(
    AGENT_PROVIDER_DEFINITIONS.find((definition) => definition.id === "claude")?.modes,
  );
  expect(registry.codex.enabled).toBe(true);
});

test("enabled: false still produces a client (enabled gate is enforced elsewhere)", async () => {
  const clients = createAllClients(logger, {
    providerOverrides: {
      claude: {
        enabled: false,
      },
    },
  });

  expect(clients.claude).toBeDefined();
  await clients.claude.isAvailable();
  expect(mockState.constructorArgs.claude.length).toBeGreaterThan(0);
  expect(clients.codex).toBeDefined();
});

test("provider override command can be PATH-resolved and still report available", async () => {
  mockState.isCommandAvailable.mockResolvedValue(true);

  const registry = buildProviderRegistry(logger, {
    providerOverrides: {
      claude: {
        command: ["claude", "--flag"],
      },
    },
  });

  await expect(registry.claude.createClient(logger).isAvailable()).resolves.toBe(true);
  expect(mockState.isCommandAvailable).toHaveBeenCalledWith("claude");
});

test("disallowedTools flows through to runtime settings", async () => {
  const registry = buildProviderRegistry(logger, {
    providerOverrides: {
      claude: {
        disallowedTools: ["WebSearch", "WebFetch"],
      },
    },
  });
  await startProvider(registry, "claude");

  expect(mockState.constructorArgs.claude[0]).toEqual({
    runtimeSettings: {
      command: undefined,
      env: undefined,
      disallowedTools: ["WebSearch", "WebFetch"],
    },
  });
});

test("derived provider inherits and merges disallowedTools from base", async () => {
  const registry = buildProviderRegistry(logger, {
    providerOverrides: {
      claude: {
        disallowedTools: ["WebSearch"],
      },
      zai: {
        extends: "claude",
        label: "ZAI",
        disallowedTools: ["ComputerUse"],
      },
    },
  });
  await startProvider(registry, "zai");

  const zaiArgs = mockState.constructorArgs.claude.find((entry) => {
    const disallowedTools: string[] | undefined =
      typeof entry.runtimeSettings === "object" && entry.runtimeSettings !== null
        ? Reflect.get(entry.runtimeSettings, "disallowedTools")
        : undefined;
    return Array.isArray(disallowedTools) && disallowedTools.includes("ComputerUse");
  });
  expect(zaiArgs).toBeDefined();
  const zaiDisallowedTools: string[] =
    typeof zaiArgs!.runtimeSettings === "object" && zaiArgs!.runtimeSettings !== null
      ? Reflect.get(zaiArgs!.runtimeSettings, "disallowedTools")
      : [];
  expect(zaiDisallowedTools).toEqual(["WebSearch", "ComputerUse"]);
});

test("extension inherits base override — override claude command, zai extends claude gets overridden command", async () => {
  const registry = buildProviderRegistry(logger, {
    providerOverrides: {
      claude: {
        command: ["/opt/custom-claude"],
      },
      zai: {
        extends: "claude",
        label: "ZAI",
      },
    },
  });
  await startProvider(registry, "claude");
  await startProvider(registry, "zai");

  expect(mockState.constructorArgs.claude).toHaveLength(2);
  expect(
    mockState.constructorArgs.claude.every((entry) => {
      const command: { argv?: string[] } | undefined =
        typeof entry.runtimeSettings === "object" && entry.runtimeSettings !== null
          ? Reflect.get(entry.runtimeSettings, "command")
          : undefined;
      return command?.argv?.[0] === "/opt/custom-claude";
    }),
  ).toBe(true);
});

describe("model merging", () => {
  test("profile models replace runtime models", async () => {
    mockState.runtimeModels.set("codex", [
      {
        provider: "codex",
        id: "runtime-pro",
        label: "Runtime Pro",
      },
    ]);

    const registry = buildProviderRegistry(logger, {
      providerOverrides: {
        codex: {
          models: [
            {
              id: "profile-fast",
              label: "Profile Fast",
            },
          ],
        },
      },
    });

    const { models } = await registry.codex.fetchCatalog({
      scope: "workspace",
      cwd: "/tmp/registry-models",
      force: false,
    });

    expect(models.map((model) => model.id)).toEqual(["profile-fast"]);
  });

  test("profile models exclude runtime models entirely", async () => {
    mockState.runtimeModels.set("codex", [
      {
        provider: "codex",
        id: "shared-model",
        label: "Runtime Label",
      },
      {
        provider: "codex",
        id: "runtime-only",
        label: "Runtime Only",
      },
    ]);

    const registry = buildProviderRegistry(logger, {
      providerOverrides: {
        codex: {
          models: [
            {
              id: "shared-model",
              label: "Profile Label",
            },
          ],
        },
      },
    });

    const { models } = await registry.codex.fetchCatalog({
      scope: "workspace",
      cwd: "/tmp/registry-models",
      force: false,
    });

    expect(models).toEqual([
      {
        provider: "codex",
        id: "shared-model",
        label: "Profile Label",
      },
    ]);
  });

  test("profile isDefault preserved without runtime models", async () => {
    mockState.runtimeModels.set("codex", [
      {
        provider: "codex",
        id: "runtime-default",
        label: "Runtime Default",
        isDefault: true,
      },
    ]);

    const registry = buildProviderRegistry(logger, {
      providerOverrides: {
        codex: {
          models: [
            {
              id: "profile-default",
              label: "Profile Default",
              isDefault: true,
            },
          ],
        },
      },
    });

    const { models } = await registry.codex.fetchCatalog({
      scope: "workspace",
      cwd: "/tmp/registry-models",
      force: false,
    });

    expect(models).toEqual([
      {
        provider: "codex",
        id: "profile-default",
        label: "Profile Default",
        isDefault: true,
      },
    ]);
  });

  test("profile thinking option default is normalized onto the model", async () => {
    const registry = buildProviderRegistry(logger, {
      providerOverrides: {
        codex: {
          models: [
            {
              id: "profile-default",
              label: "Profile Default",
              isDefault: true,
              thinkingOptions: [
                { id: "off", label: "Off" },
                { id: "max", label: "Max", isDefault: true },
              ],
            },
          ],
        },
      },
    });

    const { models } = await registry.codex.fetchCatalog({
      scope: "workspace",
      cwd: "/tmp/registry-models",
      force: false,
    });

    expect(models).toEqual([
      {
        provider: "codex",
        id: "profile-default",
        label: "Profile Default",
        isDefault: true,
        thinkingOptions: [
          { id: "off", label: "Off" },
          { id: "max", label: "Max", isDefault: true },
        ],
        defaultThinkingOptionId: "max",
      },
    ]);
  });

  test("additional models append to runtime models", async () => {
    mockState.runtimeModels.set("claude", [
      {
        provider: "claude",
        id: "runtime-pro",
        label: "Runtime Pro",
      },
    ]);

    const registry = buildProviderRegistry(logger, {
      providerOverrides: {
        claude: {
          additionalModels: [
            {
              id: "profile-fast",
              label: "Profile Fast",
            },
          ],
        },
      },
    });

    const { models } = await registry.claude.fetchCatalog({
      scope: "workspace",
      cwd: "/tmp/registry-models",
      force: false,
    });

    expect(models).toEqual([
      {
        provider: "claude",
        id: "runtime-pro",
        label: "Runtime Pro",
      },
      {
        provider: "claude",
        id: "profile-fast",
        label: "Profile Fast",
      },
    ]);
  });

  test("built-in Claude profile models replace runtime models (issue #1299)", async () => {
    mockState.runtimeModels.set("claude", [
      {
        provider: "claude",
        id: "runtime-model",
        label: "Runtime Model",
      },
      {
        provider: "claude",
        id: "shared-model",
        label: "Runtime Label",
      },
    ]);

    const registry = buildProviderRegistry(logger, {
      providerOverrides: {
        claude: {
          models: [
            {
              id: "shared-model",
              label: "Profile Label",
            },
            {
              id: "profile-model",
              label: "Profile Model",
            },
          ],
        },
      },
    });

    const { models } = await registry.claude.fetchCatalog({
      scope: "workspace",
      cwd: "/tmp/registry-models",
      force: false,
    });

    expect(models).toEqual([
      {
        provider: "claude",
        id: "shared-model",
        label: "Profile Label",
      },
      {
        provider: "claude",
        id: "profile-model",
        label: "Profile Model",
      },
    ]);
  });

  test("additional models merge onto profile replacement models", async () => {
    mockState.runtimeModels.set("codex", [
      {
        provider: "codex",
        id: "runtime-pro",
        label: "Runtime Pro",
      },
    ]);

    const registry = buildProviderRegistry(logger, {
      providerOverrides: {
        codex: {
          models: [
            {
              id: "profile-curated",
              label: "Profile Curated",
            },
          ],
          additionalModels: [
            {
              id: "profile-extra",
              label: "Profile Extra",
            },
          ],
        },
      },
    });

    const { models } = await registry.codex.fetchCatalog({
      scope: "workspace",
      cwd: "/tmp/registry-models",
      force: false,
    });

    expect(models.map((model) => model.id)).toEqual(["profile-curated", "profile-extra"]);
  });

  test("additional models override matching runtime models in place", async () => {
    mockState.runtimeModels.set("claude", [
      {
        provider: "claude",
        id: "shared-model",
        label: "Runtime Label",
        description: "Runtime description",
        metadata: {
          source: "runtime",
        },
      },
      {
        provider: "claude",
        id: "runtime-only",
        label: "Runtime Only",
      },
    ]);

    const registry = buildProviderRegistry(logger, {
      providerOverrides: {
        claude: {
          additionalModels: [
            {
              id: "shared-model",
              label: "Profile Label",
            },
          ],
        },
      },
    });

    const { models } = await registry.claude.fetchCatalog({
      scope: "workspace",
      cwd: "/tmp/registry-models",
      force: false,
    });

    expect(models).toEqual([
      {
        provider: "claude",
        id: "shared-model",
        label: "Profile Label",
        description: "Runtime description",
        metadata: {
          source: "runtime",
        },
      },
      {
        provider: "claude",
        id: "runtime-only",
        label: "Runtime Only",
      },
    ]);
  });

  test("additional model default overrides runtime default", async () => {
    mockState.runtimeModels.set("claude", [
      {
        provider: "claude",
        id: "runtime-default",
        label: "Runtime Default",
        isDefault: true,
      },
      {
        provider: "claude",
        id: "runtime-other",
        label: "Runtime Other",
      },
    ]);

    const registry = buildProviderRegistry(logger, {
      providerOverrides: {
        claude: {
          additionalModels: [
            {
              id: "profile-default",
              label: "Profile Default",
              isDefault: true,
            },
          ],
        },
      },
    });

    const { models } = await registry.claude.fetchCatalog({
      scope: "workspace",
      cwd: "/tmp/registry-models",
      force: false,
    });

    expect(models).toEqual([
      {
        provider: "claude",
        id: "runtime-default",
        label: "Runtime Default",
        isDefault: false,
      },
      {
        provider: "claude",
        id: "runtime-other",
        label: "Runtime Other",
        isDefault: false,
      },
      {
        provider: "claude",
        id: "profile-default",
        label: "Profile Default",
        isDefault: true,
      },
    ]);
  });

  test("no profile models — runtime models returned as-is", async () => {
    mockState.runtimeModels.set("claude", [
      {
        provider: "claude",
        id: "runtime-default",
        label: "Runtime Default",
        isDefault: true,
      },
    ]);

    const registry = buildProviderRegistry(logger);
    const { models } = await registry.claude.fetchCatalog({
      scope: "workspace",
      cwd: "/tmp/registry-models",
      force: false,
    });

    expect(models).toEqual([
      {
        provider: "claude",
        id: "runtime-default",
        label: "Runtime Default",
        isDefault: true,
      },
    ]);
  });

  test("built-in createClient().fetchCatalog() honors profile model replacement (issue #579)", async () => {
    mockState.runtimeModels.set("codex", [
      {
        provider: "codex",
        id: "runtime-default",
        label: "Runtime Default",
        isDefault: true,
      },
    ]);

    const registry = buildProviderRegistry(logger, {
      providerOverrides: {
        codex: {
          models: [
            {
              id: "profile-fast",
              label: "Profile Fast",
              isDefault: true,
            },
          ],
        },
      },
    });

    const client = registry.codex.createClient(logger);
    const catalog = await client.fetchCatalog({
      scope: "workspace",
      cwd: "/tmp/registry-models",
      force: false,
    });

    expect(catalog.models.map((model) => model.id)).toEqual(["profile-fast"]);
    expect(catalog.models.find((model) => model.isDefault)?.id).toBe("profile-fast");
  });

  test("built-in createClient().fetchCatalog() honors additionalModels default (issue #579)", async () => {
    mockState.runtimeModels.set("claude", [
      {
        provider: "claude",
        id: "runtime-default",
        label: "Runtime Default",
        isDefault: true,
      },
    ]);

    const registry = buildProviderRegistry(logger, {
      providerOverrides: {
        claude: {
          additionalModels: [
            {
              id: "profile-default",
              label: "Profile Default",
              isDefault: true,
            },
          ],
        },
      },
    });

    const client = registry.claude.createClient(logger);
    const catalog = await client.fetchCatalog({
      scope: "workspace",
      cwd: "/tmp/registry-models",
      force: false,
    });

    const defaultModel = catalog.models.find((model) => model.isDefault) ?? catalog.models[0];
    expect(defaultModel?.id).toBe("profile-default");
  });

  test("built-in Claude models override replaces hardcoded first-party models (issue #1299)", async () => {
    mockState.runtimeModels.set("claude", [
      { provider: "claude", id: "claude-opus-4-8", label: "Opus 4.8", isDefault: true },
      { provider: "claude", id: "claude-opus-4-7", label: "Opus 4.7" },
      { provider: "claude", id: "claude-sonnet-4-6", label: "Sonnet 4.6" },
      { provider: "claude", id: "claude-haiku-4-5", label: "Haiku 4.5" },
    ]);

    const registry = buildProviderRegistry(logger, {
      providerOverrides: {
        claude: {
          models: [
            { id: "MiniMax-M2.7", label: "MiniMax-M2.7" },
            { id: "MiniMax-M3", label: "MiniMax-M3", isDefault: true },
          ],
        },
      },
    });

    const { models } = await registry.claude.fetchCatalog({
      scope: "workspace",
      cwd: "/tmp/registry-models",
      force: false,
    });

    expect(models.map((model) => model.id)).toEqual(["MiniMax-M2.7", "MiniMax-M3"]);
    expect(models.find((model) => model.isDefault)?.id).toBe("MiniMax-M3");
  });
});

describe("fetchCatalog", () => {
  test("returns merged models and modes from fetchCatalog", async () => {
    mockState.runtimeModels.set("codex", [
      { provider: "codex", id: "codex-runtime", label: "Codex Runtime" },
    ]);

    const registry = buildProviderRegistry(logger);
    const catalog = await registry.codex.fetchCatalog({
      scope: "workspace",
      cwd: "/tmp/catalog",
      force: false,
    });

    expect(catalog.models.map((model) => model.id)).toEqual(["codex-runtime"]);
    expect(catalog.modes).toEqual([]);
  });

  test("replacement models skip runtime model discovery but preserve additionalModels", async () => {
    mockState.runtimeModels.set("codex", [
      { provider: "codex", id: "codex-runtime", label: "Codex Runtime" },
    ]);

    const registry = buildProviderRegistry(logger, {
      providerOverrides: {
        codex: {
          models: [{ id: "profile-model", label: "Profile Model" }],
          additionalModels: [{ id: "extra-model", label: "Extra Model" }],
        },
      },
    });

    const catalog = await registry.codex.fetchCatalog({
      scope: "workspace",
      cwd: "/tmp/catalog",
      force: false,
    });

    expect(catalog.models.map((model) => model.id)).toEqual(["profile-model", "extra-model"]);
  });

  test("replacement models still resolve the provider's capability-aware default mode", async () => {
    const resolveDefaultModeId = vi.fn(async () => "default");
    const injectedClient = {
      provider: "codex",
      capabilities: {},
      resolveDefaultModeId,
      isAvailable: vi.fn(async () => true),
    } satisfies Partial<AgentClient> as AgentClient;
    const registry = buildProviderRegistry(logger, {
      providerOverrides: {
        codex: { models: [{ id: "profile-model", label: "Profile Model" }] },
      },
    });

    const catalog = await registry.codex.fetchCatalog(
      { scope: "workspace", cwd: "/tmp/catalog", force: false },
      injectedClient,
    );

    expect(catalog.defaultModeId).toBe("default");
    expect(resolveDefaultModeId).toHaveBeenCalledWith({
      config: { provider: "codex", cwd: "/tmp/catalog" },
    });
  });

  test("additionalModels can override replacement model fields", async () => {
    const registry = buildProviderRegistry(logger, {
      providerOverrides: {
        codex: {
          models: [{ id: "shared-model", label: "Profile Label" }],
          additionalModels: [{ id: "shared-model", label: "Additional Label" }],
        },
      },
    });

    const catalog = await registry.codex.fetchCatalog({
      scope: "workspace",
      cwd: "/tmp/catalog",
      force: false,
    });

    expect(catalog.models).toEqual([
      {
        provider: "codex",
        id: "shared-model",
        label: "Additional Label",
      },
    ]);
  });

  test("uses injected client instead of base client when provided", async () => {
    const injectedModels: AgentModelDefinition[] = [
      { provider: "codex", id: "injected-model", label: "Injected Model" },
    ];
    const injectedModes: AgentMode[] = [{ id: "agent", label: "Agent" }];
    const injectedClient = {
      provider: "codex",
      capabilities: {},
      fetchCatalog: vi.fn(async () => ({ models: injectedModels, modes: injectedModes })),
      isAvailable: vi.fn(async () => true),
    } satisfies Partial<AgentClient> as AgentClient;

    const registry = buildProviderRegistry(logger);
    const catalog = await registry.codex.fetchCatalog(
      { cwd: "/tmp/catalog", force: false },
      injectedClient,
    );

    expect(injectedClient.fetchCatalog).toHaveBeenCalledTimes(1);
    expect(catalog.models.map((model) => model.id)).toEqual(["injected-model"]);
    expect(catalog.modes).toEqual(injectedModes);
  });

  test("uses injected client fetchCatalog when available", async () => {
    const injectedClient = {
      provider: "codex",
      capabilities: {},
      fetchCatalog: vi.fn(async () => ({
        models: [{ provider: "codex", id: "catalog-model", label: "Catalog Model" }],
        modes: [{ id: "ask", label: "Ask" }],
      })),
      isAvailable: vi.fn(async () => true),
    } satisfies Partial<AgentClient> as AgentClient;

    const registry = buildProviderRegistry(logger);
    const catalog = await registry.codex.fetchCatalog(
      { cwd: "/tmp/catalog", force: false },
      injectedClient,
    );

    expect(injectedClient.fetchCatalog).toHaveBeenCalledTimes(1);
    expect(catalog.models.map((model) => model.id)).toEqual(["catalog-model"]);
    expect(catalog.modes.map((mode) => mode.id)).toEqual(["ask"]);
  });

  test("preserves OpenCode runtime hex colorTier while inheriting static permissionTier", async () => {
    const injectedClient = {
      provider: "opencode",
      capabilities: {},
      fetchCatalog: vi.fn(async () => ({
        models: [{ provider: "opencode", id: "model-1", label: "Model 1" }],
        modes: [
          { id: "plan", label: "Plan", icon: "Bot", colorTier: "#ff6b6b" },
          { id: "build", label: "Build", icon: "Bot", colorTier: "#4ecdc4" },
          { id: "review", label: "Review", icon: "Bot", colorTier: "#ffd166" },
        ],
      })),
      isAvailable: vi.fn(async () => true),
    } satisfies Partial<AgentClient> as AgentClient;

    const registry = buildProviderRegistry(logger);
    const catalog = await registry.opencode.fetchCatalog(
      { cwd: "/tmp/catalog", force: false },
      injectedClient,
    );

    expect(catalog.modes).toEqual([
      {
        id: "plan",
        label: "Plan",
        icon: "Bot",
        colorTier: "#ff6b6b",
        permissionTier: "planning",
      },
      {
        id: "build",
        label: "Build",
        icon: "Bot",
        colorTier: "#4ecdc4",
        permissionTier: "moderate",
      },
      {
        id: "review",
        label: "Review",
        icon: "Bot",
        colorTier: "#ffd166",
      },
    ]);
  });
});
