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

async function runtimeDependencies(entry: string): Promise<string[]> {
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
          builder.onResolve({ filter: /^[^./]/ }, ({ path }) => {
            if (!isAbsolute(path) && !path.startsWith("@jagentdesk/")) {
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
  return inputs;
}
