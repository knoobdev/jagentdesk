import path from "node:path";
import { fileURLToPath } from "node:url";
import { startFakeRegistry } from "./fake-registry.js";
import { startOAuthMcpServer } from "./oauth-mcp-server.js";

// Starts the spec 46 test fixtures on 127.0.0.1 ephemeral ports and prints how to point an
// isolated daemon at them (UI screenshots, manual runs). Ctrl-C stops them.
//
//   npx tsx plugins/mcp-manager/server/test-support/serve-fixtures.ts
//
// - "Test Design" (registry com.testdesign/mcp): remote, no sign-in.
// - "Keyed" (registry com.keyed/mcp): remote, asks for an X-Api-Key header (Connect form).
// - OAuth server: remote with DCR + PKCE sign-in; install it by URL.
// - stdio: install by command `node <path>/stdio-server.mjs`.

const plain = await startOAuthMcpServer({ requireAuth: false });
const oauth = await startOAuthMcpServer();
const strict = await startOAuthMcpServer({ allowCustomScheme: false });
const registry = await startFakeRegistry([
  {
    name: "com.testdesign/mcp",
    title: "Test Design",
    description: "Design references for onboarding screens.",
    version: "1.4.0",
    websiteUrl: "https://testdesign.com",
    remotes: [{ type: "streamable-http", url: plain.mcpUrl }],
  },
  {
    name: "com.keyed/mcp",
    title: "Keyed",
    description: "Keyed test server.",
    version: "0.1.0",
    remotes: [
      {
        type: "streamable-http",
        url: `${plain.mcpUrl}?tenant=keyed`,
        headers: [{ name: "X-Api-Key", isRequired: true, isSecret: true, description: "API key" }],
      },
    ],
  },
]);
const stdio = path.join(path.dirname(fileURLToPath(import.meta.url)), "stdio-server.mjs");

console.log(
  JSON.stringify(
    {
      daemonEnv: {
        JAGENTDESK_MCP_REGISTRY_URL: registry.url,
        JAGENTDESK_MCP_NPM_REGISTRY_URL: `${registry.url}/npm`,
      },
      registryNames: ["com.testdesign/mcp", "com.keyed/mcp"],
      oauthServerUrl: oauth.mcpUrl,
      oauthServerRefusingCustomSchemeUrl: strict.mcpUrl,
      stdioCommand: `node ${stdio}`,
      mockAgentPrompts: {
        install: 'mcp-script: call mcp_install {"candidate":"com.testdesign/mcp"}',
        installOAuth: `mcp-script: call mcp_install {"url":"${oauth.mcpUrl}"}`,
        installCommand: `mcp-script: call mcp_install {"command":"node ${stdio}"}`,
        connect: 'mcp-script: call mcp_connect {"id":"<id>"}',
        destructive:
          'mcp-script: call mcp_call {"id":"stdio_server","tool":"delete_note","arguments":{"id":"n1"}}',
      },
    },
    null,
    2,
  ),
);

const stop = async () => {
  await Promise.all([plain.close(), oauth.close(), strict.close(), registry.close()]);
  process.exit(0);
};
process.on("SIGINT", () => void stop());
process.on("SIGTERM", () => void stop());
