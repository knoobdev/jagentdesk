import { describe, expect, it } from "vitest";
import { AgentToolCatalogCache } from "./agent-tool-catalog-cache.js";

function counter() {
  let builds = 0;
  return {
    build: () => {
      builds += 1;
      return { catalog: builds };
    },
    get builds() {
      return builds;
    },
  };
}

describe("AgentToolCatalogCache", () => {
  it("builds an agent's catalog once while its fingerprint holds", () => {
    const cache = new AgentToolCatalogCache<{ catalog: number }>({ ttlMs: 30_000, maxEntries: 10 });
    const snapshot = new Set(["remote-devices"]);
    const builds = counter();
    const first = cache.get("agent-1", [snapshot, "policy"], builds.build);
    expect(cache.get("agent-1", [snapshot, "policy"], builds.build)).toBe(first);
    expect(builds.builds).toBe(1);
    cache.get("agent-2", [snapshot, "policy"], builds.build);
    expect(builds.builds).toBe(2);
  });

  it("rebuilds when a part changes, on invalidation and after the TTL", () => {
    let now = 1_000;
    const cache = new AgentToolCatalogCache<{ catalog: number }>({
      ttlMs: 5_000,
      maxEntries: 10,
      now: () => now,
    });
    const builds = counter();
    cache.get("agent-1", [new Set(["a"])], builds.build);
    // A new built-in snapshot (adopted before a relaunch) is a different object.
    cache.get("agent-1", [new Set(["a"])], builds.build);
    expect(builds.builds).toBe(2);

    const parts = ["same"];
    cache.get("agent-1", parts, builds.build);
    cache.invalidate("agent-1");
    cache.get("agent-1", parts, builds.build);
    cache.invalidateAll();
    cache.get("agent-1", parts, builds.build);
    expect(builds.builds).toBe(5);

    now += 5_001;
    cache.get("agent-1", parts, builds.build);
    expect(builds.builds).toBe(6);
  });

  it("keeps at most maxEntries agents, evicting the least recently used", () => {
    const cache = new AgentToolCatalogCache<{ catalog: number }>({ ttlMs: 30_000, maxEntries: 2 });
    const builds = counter();
    cache.get("a", [], builds.build);
    cache.get("b", [], builds.build);
    cache.get("a", [], builds.build);
    cache.get("c", [], builds.build);
    expect(builds.builds).toBe(3);
    cache.get("a", [], builds.build);
    expect(builds.builds).toBe(3);
    cache.get("b", [], builds.build);
    expect(builds.builds).toBe(4);
  });
});
