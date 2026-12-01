#!/usr/bin/env node
// Local test MCP server over stdio (spec 46.7 tests). Tools:
// - echo (readOnlyHint): returns its text.
// - delete_note (destructiveHint): "deleted <id>".
// - key_status: whether TEST_API_KEY is set and its SHA-256 is TEST_EXPECTED_KEY_SHA256.
// - cwd_home: the process cwd and HOME (checks the per-server folder).
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createHash } from "node:crypto";
import { z } from "zod";

const server = new McpServer(
  { name: "test-stdio", version: "1.0.0" },
  { instructions: "Test notes server. Use it to echo text and manage test notes." },
);
server.registerTool(
  "echo",
  {
    description: "Echo the given text back.",
    inputSchema: { text: z.string() },
    annotations: { readOnlyHint: true },
  },
  async ({ text }) => ({ content: [{ type: "text", text: `echo: ${text}` }] }),
);
server.registerTool(
  "delete_note",
  {
    description: "Delete a note by id.",
    inputSchema: { id: z.string() },
    annotations: { destructiveHint: true },
  },
  async ({ id }) => ({ content: [{ type: "text", text: `deleted ${id}` }] }),
);
server.registerTool(
  "key_status",
  { description: "Report whether the API key is configured.", inputSchema: {} },
  async () => {
    const key = process.env.TEST_API_KEY;
    const ok =
      key !== undefined &&
      createHash("sha256").update(key).digest("hex") === process.env.TEST_EXPECTED_KEY_SHA256;
    let text = "no key";
    if (key) text = ok ? "key ok" : "key wrong";
    return { content: [{ type: "text", text }] };
  },
);
server.registerTool(
  "cwd_home",
  {
    description: "Working directory and HOME of the server.",
    inputSchema: {},
    annotations: { readOnlyHint: true },
  },
  async () => ({
    content: [
      {
        type: "text",
        text: JSON.stringify({
          cwd: process.cwd(),
          home: process.env.HOME,
          argv: process.argv.slice(2),
        }),
      },
    ],
  }),
);
process.stderr.write(`test-stdio started; TEST_API_KEY=${process.env.TEST_API_KEY ?? ""}\n`);
await server.connect(new StdioServerTransport());
