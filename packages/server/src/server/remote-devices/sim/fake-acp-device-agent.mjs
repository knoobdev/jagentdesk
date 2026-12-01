// A stdio ACP agent for Remote devices acceptance runs (spec 45 A45.13): no model, no account.
// Configure it as a custom ACP provider in an isolated daemon's config.json:
//   "agents": { "providers": { "devicebot": { "extends": "acp", "label": "Device test agent",
//     "command": ["node", "/abs/path/to/fake-acp-device-agent.mjs"] } } }
// On each prompt it reads the device context line the device page adds
// (`[Device: "<name>" · id <key> · <os> — …]`), says what it received, and drives that device
// through the daemon's real MCP server: device_screenshot, then device_open for "open <App>" /
// "mở <App>", then device_screenshot again. Every call shows in the chat as a tool call.
import { Readable, Writable } from "node:stream";
import { AgentSideConnection, ndJsonStream } from "@agentclientprotocol/sdk";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const sessions = new Map();
let nextCall = 0;

function promptText(prompt) {
  return prompt
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("\n");
}

/** `{ key, name, os }` from the device context line, or null. */
export function parseDeviceContext(text) {
  const match = /\[Device: "([^"]+)" · id (\S+) · ([^—\]]+?) —/u.exec(text);
  return match ? { name: match[1], key: match[2], os: match[3].trim() } : null;
}

/**
 * "click display 2 at 100,100" / "click all displays at 2020,100" (ADR-0082): the display and the
 * point in pixels of that display's screenshot, or null.
 */
export function clickOnDisplay(text) {
  const match = /\bclick\s+(?:display\s+(\d+)|(all)\s+displays?)\s+at\s+(\d+)\s*,\s*(\d+)/iu.exec(
    text,
  );
  if (!match) return null;
  return { display: match[1] ?? "all", x: Number(match[3]), y: Number(match[4]) };
}

/** The app named in "open Chrome" / "mở Chrome", if any. */
export function appToOpen(text) {
  const match = /(?:\bopen|\bmở)\s+([\p{L}\p{N}][\p{L}\p{N} .-]{0,40})/iu.exec(text);
  return match ? match[1].trim().replace(/[.!?]+$/u, "") : null;
}

async function connectMcp(servers) {
  for (const server of servers ?? []) {
    const client = new Client({ name: "fake-acp-device-agent", version: "1" });
    try {
      if (server.type === "http" || server.url) {
        const headers = Object.fromEntries((server.headers ?? []).map((h) => [h.name, h.value]));
        await client.connect(
          new StreamableHTTPClientTransport(new URL(server.url), { requestInit: { headers } }),
        );
      } else {
        const env = Object.fromEntries((server.env ?? []).map((e) => [e.name, e.value]));
        await client.connect(
          new StdioClientTransport({
            command: server.command,
            args: server.args ?? [],
            env: { ...process.env, ...env },
          }),
        );
      }
      const { tools } = await client.listTools();
      if (tools.some((tool) => tool.name === "device_screenshot")) return client;
      await client.close();
    } catch {
      await client.close().catch(() => {});
    }
  }
  return null;
}

const stream = ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin));
export const connection = new AgentSideConnection((agent) => {
  const say = (sessionId, text) =>
    agent.sessionUpdate({
      sessionId,
      update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text } },
    });

  async function callTool(sessionId, mcp, name, args) {
    const toolCallId = `call_${++nextCall}`;
    await agent.sessionUpdate({
      sessionId,
      update: {
        sessionUpdate: "tool_call",
        toolCallId,
        title: name,
        kind: name === "device_screenshot" ? "read" : "execute",
        status: "in_progress",
        rawInput: args,
      },
    });
    const result = await mcp.callTool({ name, arguments: args });
    const text = (result.content ?? [])
      .filter((part) => part.type === "text")
      .map((part) => part.text)
      .join("\n");
    await agent.sessionUpdate({
      sessionId,
      update: {
        sessionUpdate: "tool_call_update",
        toolCallId,
        status: result.isError ? "failed" : "completed",
        rawOutput: { text },
        content: [{ type: "content", content: { type: "text", text } }],
      },
    });
    return { text, isError: result.isError === true };
  }

  return {
    async initialize() {
      return {
        protocolVersion: 1,
        // loadSession: an agent created before a daemon restart is resumed into the same session.
        agentCapabilities: { loadSession: true, mcpCapabilities: { http: true, sse: false } },
      };
    },
    async newSession({ mcpServers }) {
      const sessionId = `session-${sessions.size + 1}`;
      sessions.set(sessionId, { mcpServers, mcp: null });
      return { sessionId };
    },
    async loadSession({ sessionId, mcpServers }) {
      sessions.set(sessionId, { mcpServers, mcp: null });
      return {};
    },
    async authenticate() {
      return {};
    },
    async prompt({ sessionId, prompt }) {
      const session = sessions.get(sessionId) ?? { mcpServers: [], mcp: null };
      sessions.set(sessionId, session);
      const text = promptText(prompt);
      const device = parseDeviceContext(text);
      if (!device) {
        await say(sessionId, "No device context in this message.");
        return { stopReason: "end_turn" };
      }
      await say(
        sessionId,
        `Device context received: "${device.name}" (id ${device.key}, ${device.os}).\n\n`,
      );
      session.mcp ??= await connectMcp(session.mcpServers);
      if (!session.mcp) {
        await say(sessionId, "The device tools are not available to me.");
        return { stopReason: "end_turn" };
      }
      const asked = text.replace(/\[Device:[^\n]*\]\s*/gu, "");
      const click = clickOnDisplay(asked);
      if (click) {
        // device_screenshot first: click coordinates are pixels of that display's screenshot.
        const shot = await callTool(sessionId, session.mcp, "device_screenshot", {
          device: device.key,
          display: click.display,
        });
        const clicked = shot.isError
          ? shot
          : await callTool(sessionId, session.mcp, "device_click", {
              device: device.key,
              display: click.display,
              x: click.x,
              y: click.y,
            });
        await say(sessionId, clicked.isError ? clicked.text : `Done: ${clicked.text}`);
        return { stopReason: "end_turn" };
      }
      const before = await callTool(sessionId, session.mcp, "device_screenshot", {
        device: device.key,
      });
      const app = appToOpen(asked);
      if (app && !before.isError) {
        const opened = await callTool(sessionId, session.mcp, "device_open", {
          device: device.key,
          app,
          // oxlint-disable-next-line unicorn/no-thenable -- spec 45.3 names this tool argument `then`
          then: "screenshot",
        });
        await say(
          sessionId,
          opened.isError
            ? `Could not open ${app} on ${device.name}: ${opened.text}`
            : `Opened ${app} on ${device.name}.`,
        );
      } else {
        await say(sessionId, before.isError ? before.text : `Looked at ${device.name}.`);
      }
      return { stopReason: "end_turn" };
    },
    async cancel() {},
  };
}, stream);
