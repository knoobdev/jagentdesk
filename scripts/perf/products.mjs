// Product profiles for the performance bench (spec 47.3). JAgentDesk is a Paseo fork, so both
// desktop apps share the same launch contract with a different env prefix and names.
import path from "node:path";

// Built into both products.
const CORE_PROVIDERS = ["claude", "codex", "copilot", "opencode", "pi", "omp"];
// JAgentDesk also ships these ACP catalog providers; Paseo 0.18.2 rejects unknown ids.
const JAGENTDESK_EXTRA_PROVIDERS = ["cursor", "kimi", "kiro", "gemini"];

const USAGE_SOURCES = [
  "claude-usage-source",
  "codex-usage-source",
  "copilot-usage-source",
  "cursor-usage-source",
  "grok-usage-source",
  "kimi-usage-source",
  "minimax-usage-source",
  "omp-usage-source",
  "opencode-go-usage-source",
  "openrouter-host-usage-source",
  "zai-usage-source",
];

function disabledProviders(ids) {
  return Object.fromEntries(ids.map((id) => [id, { enabled: false }]));
}

export const PRODUCTS = {
  jagentdesk: {
    id: "jagentdesk",
    label: "JAgentDesk",
    executableName: "JAgentDesk",
    envPrefix: "JAGENTDESK",
    cliName: "jagentdesk",
    pidFile: "jagentdesk.pid",
    // Home and host: the host pins the bench daemon, the home keeps the CLI's own files there.
    cliTargetsHost: true,
    userDataGuard: "Application Support/JAgentDesk",
    /** Written before the daemon's first start: no real provider, no usage source, no relay. */
    config(listen) {
      return {
        version: 1,
        daemon: { listen, relay: { enabled: false } },
        builtinPlugins: Object.fromEntries(USAGE_SOURCES.map((id) => [id, { enabled: false }])),
        usage: { enabled: false },
        agents: {
          providers: disabledProviders([...CORE_PROVIDERS, ...JAGENTDESK_EXTRA_PROVIDERS]),
        },
      };
    },
  },
  paseo: {
    id: "paseo",
    label: "Paseo",
    executableName: "Paseo",
    envPrefix: "PASEO",
    cliName: "paseo",
    pidFile: "paseo.pid",
    // Paseo's CLI refuses PASEO_HOME with PASEO_HOST; the home's pid lock names the bench daemon.
    cliTargetsHost: false,
    userDataGuard: "Application Support/Paseo",
    config(listen) {
      return {
        version: 1,
        daemon: { listen, relay: { enabled: false }, usage: { enabled: false } },
        agents: { providers: disabledProviders(CORE_PROVIDERS) },
      };
    },
  },
};

export function getProduct(id) {
  const product = PRODUCTS[id];
  if (!product) {
    throw new Error(`Unknown product "${id}". Use one of: ${Object.keys(PRODUCTS).join(", ")}`);
  }
  return product;
}

export function appPaths(product, appPath) {
  return {
    executable: path.join(appPath, "Contents", "MacOS", product.executableName),
    cli: path.join(appPath, "Contents", "Resources", "bin", product.cliName),
  };
}

/**
 * Env for the app and its daemon. Everything the daemon could use to reach the user's own
 * accounts or services is pointed into the run directory.
 */
export function buildAppEnv({ product, home, userData, listen, runDir, baseEnv }) {
  const p = product.envPrefix;
  const env = {};
  for (const [key, value] of Object.entries(baseEnv)) {
    if (key.startsWith("CLAUDE")) continue;
    if (key.startsWith("JAGENTDESK_") || key.startsWith("PASEO_")) continue;
    if (key === "ELECTRON_RUN_AS_NODE") continue;
    env[key] = value;
  }
  Object.assign(env, {
    [`${p}_HOME`]: home,
    [`${p}_LISTEN`]: listen,
    [`${p}_ELECTRON_USER_DATA_DIR`]: userData,
    // The mock provider is listed only for development daemons; nothing else reads this flag
    // (provider-registry.ts in both products).
    [`${p}_NODE_ENV`]: "development",
    [`${p}_TAILSCALE_ENABLED`]: "0",
    [`${p}_RELAY_ENABLED`]: "0",
    [`${p}_LOCAL_SPEECH_AUTO_DOWNLOAD`]: "0",
    [`${p}_DICTATION_ENABLED`]: "0",
    [`${p}_VOICE_MODE_ENABLED`]: "0",
    [`${p}_DISABLE_SINGLE_INSTANCE_LOCK`]: "1",
    XDG_STATE_HOME: path.join(runDir, "xdg-state"),
    OPENCODE_CONFIG_DIR: path.join(runDir, "opencode-config"),
  });
  return env;
}

export function cliEnv({ product, home, listen, runDir, baseEnv }) {
  const env = buildAppEnv({ product, home, userData: "", listen, runDir, baseEnv });
  delete env[`${product.envPrefix}_ELECTRON_USER_DATA_DIR`];
  if (product.cliTargetsHost) env[`${product.envPrefix}_HOST`] = listen;
  return env;
}
