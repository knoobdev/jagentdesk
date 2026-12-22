import { describe, expect, it } from "vitest";
import { canDeferInstructions, DEFERRED_INSTRUCTIONS_KEY, hasDeferredInstructions, shouldSkipSpawnedAgent } from "./agent-scope";
import { genuiSettings } from "./settings";

describe("spawned-agent instruction preference", () => {
  it("defaults off for existing settings", () => {
    expect(genuiSettings.schema.parse({}).skipSpawnedAgents).toBe(false);
  });
  it("keeps existing behavior when disabled", () => {
    expect(shouldSkipSpawnedAgent(false, { "jagentdesk.parent-agent-id": "parent" })).toBe(false);
  });
  it("skips child agents only when enabled", () => {
    expect(shouldSkipSpawnedAgent(true, { "jagentdesk.parent-agent-id": "parent" })).toBe(true);
    expect(shouldSkipSpawnedAgent(true)).toBe(false);
    expect(shouldSkipSpawnedAgent(true, { "jagentdesk.parent-agent-id": "" })).toBe(false);
  });
  it("keeps the reference for user-facing usage-router handoffs", () => {
    expect(shouldSkipSpawnedAgent(true, { "jagentdesk.parent-agent-id": "parent", "usage-router": "handoff" })).toBe(false);
  });
});

describe("host support detection", () => {
  it("accepts a create request with metadata and workspaceId (Paseo 0.18+)", () => {
    expect(canDeferInstructions({ metadata: {}, workspaceId: null })).toBe(true);
    expect(canDeferInstructions({ metadata: {}, workspaceId: "w1" })).toBe(true);
  });
  it("rejects a 0.14/0.15 request with neither field", () => {
    expect(canDeferInstructions({})).toBe(false);
  });
  it("rejects a 0.16/0.17-shaped request: metadata alone does not prove appendSystemPrompt", () => {
    expect(canDeferInstructions({ metadata: {} })).toBe(false);
  });
  it("reads the deferred flag only when set to true", () => {
    expect(hasDeferredInstructions(undefined)).toBe(false);
    expect(hasDeferredInstructions({})).toBe(false);
    expect(hasDeferredInstructions({ [DEFERRED_INSTRUCTIONS_KEY]: true })).toBe(true);
  });
});
