import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { createTestLogger } from "../../test-utils/test-logger.js";
import type { AgentClient } from "./agent-sdk-types.js";
import { isLazyAgentClientLoaded } from "./lazy-agent-client.js";
import {
  ACP_PROVIDER_CLIENTS,
  BUILTIN_PROVIDER_CLIENTS,
  createAcpProviderClient,
  getBuiltinProviderClientFactory,
  loadGenericAcpProviderClient,
} from "./provider-clients.js";
import type { ProviderClientFactoryOptions } from "./provider-registry.js";
import { OpenCodeBridge } from "./providers/opencode/bridge.js";

const logger = createTestLogger();

const OPTIONAL_MEMBERS = [
  "catalogRefresh",
  "resolveUsageLaunch",
  "requireLaunchWrap",
  "getCatalogCacheKey",
  "getCatalogBinaryFingerprint",
  "resolveConfiguredModel",
  "resolveDefaultModeId",
  "resolveCreateConfig",
  "isCreateConfigUnattended",
  "listCommands",
  "listControls",
  "effectiveOptions",
  "listImportableSessions",
  "importSession",
  "checkAvailability",
  "getDiagnostic",
  "archiveNativeSession",
  "unarchiveNativeSession",
  "shutdown",
  "retire",
] as const;

/** Everything the registry and its callers read from a client without awaiting it. */
function surfaceOf(client: AgentClient) {
  const installation = client.installation;
  return {
    provider: client.provider,
    capabilities: client.capabilities,
    catalogRefresh: client.catalogRefresh,
    members: OPTIONAL_MEMBERS.filter((name) => client[name] !== undefined),
    installation: installation
      ? {
          installUrl: installation.installUrl,
          updateUrl: installation.updateUrl,
          members: (["inspect", "checkForUpdates", "update"] as const).filter(
            (name) => installation[name] !== undefined,
          ),
        }
      : undefined,
  };
}

const VARIANTS: Array<{ name: string; options?: ProviderClientFactoryOptions }> = [
  { name: "built-in" },
  {
    name: "custom provider on top",
    options: {
      customProvider: { id: "custom", label: "Custom", extends: "x" },
      claudeSpawnEnv: async () => null,
      openCodeProviderInjection: async () => null,
    },
  },
  {
    name: "with the OpenCode bridge",
    options: {
      openCodeBridge: new OpenCodeBridge({
        jagentdeskHome: path.join(tmpdir(), "jagentdesk-lazy-client-bridge"),
        logger,
      }),
    },
  },
];

describe("lazy provider clients answer like the real client before it loads", () => {
  for (const [provider, entry] of Object.entries(BUILTIN_PROVIDER_CLIENTS)) {
    test.each(VARIANTS)(`${provider} ($name)`, async ({ options }) => {
      const lazy = getBuiltinProviderClientFactory(provider)(logger, undefined, options);
      const real = (await entry.load())(logger, undefined, options);
      expect(surfaceOf(lazy)).toEqual(surfaceOf(real));
      expect(isLazyAgentClientLoaded(lazy)).toBe(false);
      await real.shutdown?.();
    });
  }

  const acpIds = [...Object.keys(ACP_PROVIDER_CLIENTS), "my-agent"];
  test.each(acpIds)("ACP provider %s", async (providerId) => {
    const options = {
      logger,
      command: ["my-agent", "acp"] as [string, string],
      providerId,
      label: providerId,
    };
    const lazy = createAcpProviderClient(options);
    const load = ACP_PROVIDER_CLIENTS[providerId] ?? loadGenericAcpProviderClient;
    const real = (await load())(options);
    expect(surfaceOf(lazy)).toEqual(surfaceOf(real));
    expect(isLazyAgentClientLoaded(lazy)).toBe(false);
  });
});

describe("a lazy provider client", () => {
  test("loads its class on the first call that needs the provider, once", async () => {
    const client = getBuiltinProviderClientFactory("mock")(logger);
    expect(isLazyAgentClientLoaded(client)).toBe(false);
    await client.shutdown?.();
    expect(isLazyAgentClientLoaded(client)).toBe(false);

    const [first, second] = await Promise.all([
      client.fetchCatalog({ scope: "global", force: false }),
      client.listImportableSessions?.(),
    ]);
    expect(isLazyAgentClientLoaded(client)).toBe(true);
    expect(first.models.length).toBeGreaterThan(0);
    expect(Array.isArray(second)).toBe(true);
  });

  test("answers create-config questions without loading", () => {
    const client = getBuiltinProviderClientFactory("opencode")(logger);
    const resolved = client.resolveCreateConfig?.({
      provider: "opencode",
      requestedMode: "full-access",
      providerOptions: undefined,
      parent: null,
      unattended: false,
      availableModes: [{ id: "build", label: "Build" }],
    });
    expect(resolved).toEqual({ modeId: "build", providerOptions: { auto_accept: true } });
    expect(isLazyAgentClientLoaded(client)).toBe(false);
  });
});
