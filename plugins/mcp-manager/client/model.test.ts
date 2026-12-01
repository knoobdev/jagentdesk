import { describe, expect, it } from "vitest";
import type { McpConnectState } from "./store";
import {
  connectCardView,
  isUpdateCard,
  readInstallCard,
  readOAuthState,
  sourceLabel,
  toolHints,
} from "./model";
import { mcpPillBucket, mcpStatusBucket, mcpStatusKey } from "./status";

const card = {
  id: "mobbin",
  name: "Mobbin",
  publisher: "Mobbin",
  sourceUrl: "https://registry.modelcontextprotocol.io/v0/servers/com.mobbin/mcp",
  official: true,
  transport: "stdio",
  command: "npx -y @mobbin/mcp@1.2.3",
  url: null,
  version: "1.2.3",
  needs: ["MOBBIN_API_KEY"],
  host: "studio-mac",
  replaces: false,
};

describe("install card", () => {
  it("reads the card from the permission metadata", () => {
    expect(readInstallCard({ metadata: { mcpInstall: card } })).toEqual(card);
  });
  it("ignores other permission requests", () => {
    expect(readInstallCard({ metadata: { botCard: {} } })).toBeNull();
    expect(readInstallCard({})).toBeNull();
  });
  it("titles another pinned version of an installed server as an update", () => {
    expect(isUpdateCard(card)).toBe(false);
    expect(isUpdateCard({ ...card, replaces: true, previousVersion: "1.2.0" })).toBe(true);
    expect(isUpdateCard({ ...card, replaces: true, previousVersion: "1.2.3" })).toBe(false);
    expect(isUpdateCard({ ...card, replaces: true, version: null })).toBe(false);
  });
});

describe("status", () => {
  it("maps server status to the shared status-dot buckets", () => {
    expect(mcpStatusBucket("ready")).toBe("attention");
    expect(mcpStatusBucket("needs_sign_in")).toBe("needs_input");
    expect(mcpStatusBucket("error")).toBe("failed");
    expect(mcpStatusBucket("starting")).toBe("running");
    expect(mcpStatusBucket("stopped")).toBe("done");
    expect(mcpStatusKey("future_state")).toBe("mcpManager.status.stopped");
  });
  it("marks the pill with what needs the user first", () => {
    expect(mcpPillBucket(["ready", "ready"])).toBeNull();
    expect(mcpPillBucket(["ready", "error", "needs_sign_in"])).toBe("needs_input");
    expect(mcpPillBucket(["starting", "error"])).toBe("failed");
  });
});

describe("connect card", () => {
  const signedOut = { auth: { connected: false }, status: "needs_sign_in" };
  const signedIn = { auth: { connected: true }, status: "ready" };
  const view = (state: McpConnectState, server = signedOut) => connectCardView(state, server).kind;
  it("follows the flow in progress", () => {
    expect(view({ phase: "idle" })).toBe("connect");
    expect(view({ phase: "starting" })).toBe("starting");
    expect(view({ phase: "waiting", flowId: "f", expiresAt: 1 })).toBe("waiting");
    expect(view({ phase: "timed_out" })).toBe("timed_out");
    expect(view({ phase: "connected", toolCount: 3 })).toBe("connected");
    expect(connectCardView({ phase: "failed", message: "denied" }, signedOut)).toEqual({
      kind: "failed",
      message: "denied",
    });
  });
  it("shows Connected for a server signed in elsewhere", () => {
    expect(view({ phase: "idle" }, signedIn)).toBe("connected");
    expect(connectCardView({ phase: "idle" }, null).kind).toBe("connect");
  });
  it("reads the OAuth state from the authorize URL", () => {
    expect(readOAuthState("https://auth.example.test/authorize?client_id=a&state=s%201")).toBe(
      "s 1",
    );
    expect(readOAuthState("not a url")).toBeNull();
  });
});

describe("detail helpers", () => {
  const t = (key: string) => key.split(".").pop() ?? key;
  it("lists tool hints", () => {
    expect(
      toolHints(
        {
          name: "delete_item",
          agentToolName: "mcp__x__delete_item",
          description: null,
          annotations: { destructiveHint: true },
          needsApproval: true,
        },
        t,
      ),
    ).toEqual(["destructive", "asksFirst"]);
    expect(
      toolHints(
        {
          name: "list",
          agentToolName: "mcp__x__list",
          description: null,
          annotations: { readOnlyHint: true, idempotentHint: true },
          needsApproval: false,
        },
        t,
      ),
    ).toEqual(["readOnly", "idempotent"]);
  });
  it("labels the source by host, else the command", () => {
    expect(
      sourceLabel({ sourceUrl: "https://github.com/acme/mcp", url: null, command: null }),
    ).toBe("github.com");
    expect(sourceLabel({ sourceUrl: null, url: null, command: "uvx acme-mcp==1.0" })).toBe(
      "uvx acme-mcp==1.0",
    );
  });
});
