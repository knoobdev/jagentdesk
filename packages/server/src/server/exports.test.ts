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
