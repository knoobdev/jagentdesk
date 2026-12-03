import { expect, test } from "vitest";

test("keeps daemon-client APIs out of the server public entry", async () => {
  const serverExports = await import("./exports.js");

  expect(serverExports.createJAgentDeskDaemon).toBeTypeOf("function");
  expect(serverExports.resolveJAgentDeskHome).toBeTypeOf("function");

  for (const name of [
    "DaemonClient",
    "DaemonClientConfig",
    "ConnectionState",
    "DaemonEvent",
    "WebSocketFactory",
    "WebSocketLike",
  ]) {
    expect(serverExports).not.toHaveProperty(name);
  }
});

// Spec 47.1 (ported from Paseo #5007): desktop main and the CLI manage a daemon without running
// one. They import the narrow `@jagentdesk/server/*` subpaths; the root entry loads daemon
// bootstrap (every provider SDK, the Kubernetes client, the 23 MB wire validator) into their
// process. Production runs the emitted modules unbundled, so the dependency tree is checked with
// tree-shaking off: an unused re-export still costs its whole tree.
const DAEMON_RUNTIME = /\/(?:bootstrap|session|agent-manager)\.[jt]s$/;
const WIRE_SCHEMAS = /\/(?:bootstrap|messages)\.[jt]s$/;
const WIRE_VALIDATOR = /\/(?:ws-outbound\.aot|daemon-client)\.[jt]s$/;

test.each([
  ["desktop main process", "../../../desktop/src/main.ts", DAEMON_RUNTIME],
  ["CLI command tree", "../../../cli/src/cli.ts", DAEMON_RUNTIME],
  ["CLI --version and hooks", "../../../cli/src/fast-path.ts", WIRE_VALIDATOR],
  ["CLI --version and hooks", "../../../cli/src/fast-path.ts", WIRE_SCHEMAS],
  ["process", "@jagentdesk/server/process", WIRE_SCHEMAS],
  ["daemon files", "@jagentdesk/server/daemon-files", WIRE_SCHEMAS],
  ["configuration", "@jagentdesk/server/configuration", WIRE_SCHEMAS],
  ["device signature", "@jagentdesk/server/device-signature", WIRE_SCHEMAS],
  ["desktop handoff", "@jagentdesk/server/desktop-handoff", WIRE_SCHEMAS],
])("%s stays out of the daemon runtime (%#)", async (_name, entry, forbidden) => {
  const inputs = await runtimeDependencies(entry);
  expect(inputs.filter((file) => forbidden.test(file))).toEqual([]);
});

// Spec 47.1: the daemon loads these on first use (a cluster, a database, an SSH server, a host
// link or a built-in plugin worker). A static import anywhere in the daemon graph puts them in
// every idle daemon: tens of MB, and the wire validator also defeats outbound-validator-swap.ts.
const ON_DEMAND_PACKAGES = [
  "@kubernetes/client-node",
  "ssh2",
  "mongodb",
  "mssql",
  "oracledb",
  "mysql2",
  "pg",
  "@clickhouse/client",
];

test("the daemon entry loads Kubernetes, SSH, database drivers and the wire client on demand", async () => {
  const { inputs, externals } = await staticDependencies("./daemon-worker.ts");
  expect(inputs.filter((file) => WIRE_VALIDATOR.test(file))).toEqual([]);
  expect(
    ON_DEMAND_PACKAGES.filter((name) =>
      externals.some((path) => path === name || path.startsWith(`${name}/`)),
    ),
  ).toEqual([]);
});

// Spec 47.1 (perf3): provider SDKs, the MCP client, the syntax grammars and the libraries of
// single features load with the first session, server, diff or feature that needs them. Each was
// measured in the idle daemon's heap (MB): Claude Agent SDK ~10, highlight grammars 8.4, MCP
// client 3.9, node-forge ~3, ACP SDK 2.5, OpenAI 1.8, ajv 0.8, qrcode 0.7, markdown-it ~0.5.
const FIRST_USE_PACKAGES = [
  "@anthropic-ai/claude-agent-sdk",
  "@modelcontextprotocol/sdk",
  "@agentclientprotocol/sdk",
  "node-forge",
  "markdown-it",
  "openai",
  "ajv",
  "qrcode",
];
// esbuild names inputs relative to this package ("../highlight/src/index.ts").
const FIRST_USE_WORKSPACE_FILES = /(?:^|\/)highlight\/(?:src|dist)\//;
// Plugin agent tools describe their input with it (plugins/agent-tools.ts); it is the SDK's
// JSON-schema helper, not its client.
const ALLOWED_SDK_PATHS = new Set(["@modelcontextprotocol/sdk/server/zod-json-schema-compat.js"]);

test("the daemon entry loads provider SDKs, the MCP client and the syntax grammars on first use", async () => {
  const { inputs, externals } = await staticDependencies("./daemon-worker.ts");
  expect(inputs.filter((file) => FIRST_USE_WORKSPACE_FILES.test(file))).toEqual([]);
  expect(
    FIRST_USE_PACKAGES.filter((name) =>
      externals.some(
        (path) => !ALLOWED_SDK_PATHS.has(path) && (path === name || path.startsWith(`${name}/`)),
      ),
    ),
  ).toEqual([]);
});

// Spec 47.1 (perf5): a provider's client class loads with the first call that runs the provider
// (provider-clients.ts); the registry answers from static surfaces until then. With every class
// loaded the idle daemon held 11.4 MB more heap. Only these small modules stay static.
const STATIC_PROVIDER_FILES = new Set([
  "agent/providers/acp-create-config.ts",
  "agent/providers/opencode-create-config.ts",
  "agent/providers/claude/models.ts",
  "agent/providers/claude/model-manifest.ts",
  "agent/providers/claude/project-dir.ts",
  "agent/providers/diagnostic-utils.ts",
  "agent/providers/provider-runner.ts",
  "agent/providers/opencode/bridge.ts",
]);

test("the daemon entry loads provider client classes on first use", async () => {
  const { inputs } = await staticDependencies("./daemon-worker.ts");
  const providerFiles = inputs
    .map((file) => file.replace(/^.*?src\/server\//, ""))
    .filter((file) => file.startsWith("agent/providers/"));
  expect(providerFiles.filter((file) => !STATIC_PROVIDER_FILES.has(file))).toEqual([]);
});

async function runtimeDependencies(entry: string): Promise<string[]> {
  return (await bundleGraph(entry, { staticOnly: false })).inputs;
}

function staticDependencies(entry: string) {
  return bundleGraph(entry, { staticOnly: true });
}

async function bundleGraph(
  entry: string,
  options: { staticOnly: boolean },
): Promise<{ inputs: string[]; externals: string[] }> {
  const externals: string[] = [];
  const { build } = await import("esbuild");
  const { fileURLToPath } = await import("node:url");
  const { isAbsolute } = await import("node:path");
  const result = await build({
    stdin: {
      contents: `import ${JSON.stringify(entry.startsWith("@") ? entry : fileURLToPath(new URL(entry, import.meta.url)))};`,
      resolveDir: fileURLToPath(new URL(".", import.meta.url)),
    },
    bundle: true,
    write: false,
    metafile: true,
    treeShaking: false,
    platform: "node",
    conditions: ["source"],
    format: "esm",
    logLevel: "silent",
    plugins: [
      {
        name: "external-vendors",
        setup(builder) {
          if (options.staticOnly) {
            // A dynamic import is the on-demand boundary: do not follow it.
            builder.onResolve({ filter: /.*/ }, ({ path, kind }) =>
              kind === "dynamic-import" ? { path, external: true } : undefined,
            );
          }
          builder.onResolve({ filter: /^[^./]/ }, ({ path }) => {
            if (!isAbsolute(path) && !path.startsWith("@jagentdesk/")) {
              externals.push(path);
              return { path, external: true };
            }
            return undefined;
          });
        },
      },
    ],
  });
  const inputs = Object.keys(result.metafile.inputs);
  expect(inputs.length).toBeGreaterThan(1);
  return { inputs, externals };
}
