import type { NativeMcpRpcClient } from "../../../../packages/server/src/server/plugins/builtin/host-api.js";

// Stands in for `codex app-server` in tests: answers the native MCP methods the Save to Figma
// connector drives (ADR-0040) and forwards `mcpServer/tool/call` to the fake Figma MCP over
// JSON-RPC. No real Codex runs, so no model and no account is involved. `methods` records every
// call so a test can prove `turn/start` never happens.

export interface FakeCodex {
  factory: () => Promise<NativeMcpRpcClient>;
  methods: string[];
  /** Figma's MCP reports `notLoggedIn` until this is set. */
  signedIn: boolean;
}

export function fakeCodex(mcpUrl: string, options: { signedIn?: boolean } = {}): FakeCodex {
  const fake: FakeCodex = {
    methods: [],
    signedIn: options.signedIn ?? true,
    factory: async () => {
      let id = 0;
      const rpc = async (method: string, params: unknown) => {
        const response = await fetch(mcpUrl, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
        });
        const body = (await response.json()) as { result?: unknown; error?: { message: string } };
        if (body.error) throw new Error(body.error.message);
        return body.result;
      };
      const client: NativeMcpRpcClient = {
        async request(method, params) {
          fake.methods.push(method);
          switch (method) {
            case "initialize":
              return { userAgent: "fake" };
            case "thread/start":
              return { thread: { id: "thread-1" } };
            case "mcpServerStatus/list": {
              if (!fake.signedIn)
                return {
                  data: [{ name: "figma", runtimeStatus: "connected", authStatus: "notLoggedIn" }],
                };
              const listed = (await rpc("tools/list", {})) as {
                tools: { name: string; inputSchema: unknown }[];
              };
              const tools = Object.fromEntries(listed.tools.map((tool) => [tool.name, tool]));
              return {
                data: [
                  { name: "figma", runtimeStatus: "connected", authStatus: "loggedIn", tools },
                ],
              };
            }
            case "mcpServer/oauth/login":
              return { authorizationUrl: "https://www.figma.com/oauth/mcp?state=test" };
            case "mcpServer/tool/call": {
              const call = params as { tool: string; arguments: unknown };
              return rpc("tools/call", { name: call.tool, arguments: call.arguments });
            }
            default:
              throw new Error(`Unexpected method ${method}`);
          }
        },
        notify(method) {
          fake.methods.push(method);
        },
        setRequestHandler() {},
        setNotificationHandler() {},
        setUnexpectedTerminationHandler() {},
        async dispose() {},
      };
      return client;
    },
  };
  return fake;
}
