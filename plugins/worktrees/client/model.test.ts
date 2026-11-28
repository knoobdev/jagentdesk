import { describe, expect, it } from "vitest";
import type { WorktreeEntry } from "@jagentdesk/protocol/worktrees";
import {
  formatBytes,
  isCleanupCandidate,
  knownStatuses,
  matchesFilter,
  middleEllipsis,
  shortenPath,
  sortWorktrees,
  totalBytes,
  applyWorktreeSizes,
} from "./model";

function entry(overrides: Partial<WorktreeEntry> = {}): WorktreeEntry {
  return {
    path: "/Users/me/.jagentdesk/worktrees/abc/feature",
    name: "feature",
    repoRoot: "/Users/me/src/app",
    projectId: "prj",
    projectName: "app",
    branch: "feature",
    head: "abc",
    createdByJAgentDesk: true,
    createdBy: { kind: "agent", agentId: "a1" },
    workspaceIds: ["w1"],
    agents: [],
    runningAgentIds: [],
    statuses: ["idle"],
    uncommittedFiles: 0,
    unpushedCommits: 0,
    branchSafeToDelete: true,
    size: { bytes: 1024, dependencyBytes: 0, computedAtMs: 1, pending: false },
    createdAtMs: 1,
    lastUsedAtMs: 1,
    ...overrides,
  };
}

describe("worktrees model", () => {
  it("formats sizes in 1024 steps", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(312 * 1024 * 1024)).toBe("312 MB");
    expect(formatBytes(8.44 * 1024 ** 3)).toBe("8.4 GB");
  });

  it("keeps both ends of a long path", () => {
    expect(middleEllipsis("/private/tmp/a/home/worktrees/0766po0n/wt-running", 24)).toBe(
      "/private/tmp…/wt-running",
    );
    expect(middleEllipsis("short", 24)).toBe("short");
  });

  it("shortens home paths to ~", () => {
    expect(shortenPath("/Users/me/src/app")).toBe("~/src/app");
    expect(shortenPath("/home/me/x")).toBe("~/x");
    expect(shortenPath("/opt/x")).toBe("/opt/x");
  });

  it("offers only idle, clean, pushed JAgentDesk worktrees for clean up", () => {
    expect(isCleanupCandidate(entry())).toBe(true);
    expect(isCleanupCandidate(entry({ createdByJAgentDesk: false }))).toBe(false);
    expect(
      isCleanupCandidate(entry({ statuses: ["idle", "uncommitted"], uncommittedFiles: 1 })),
    ).toBe(false);
    expect(isCleanupCandidate(entry({ statuses: ["idle", "unpushed"], unpushedCommits: 2 }))).toBe(
      false,
    );
    expect(isCleanupCandidate(entry({ statuses: ["in_use"] }))).toBe(false);
    expect(isCleanupCandidate(entry({ statuses: ["missing"] }))).toBe(false);
  });

  it("filters, sorts and totals", () => {
    const rows = [
      entry({
        name: "a",
        statuses: ["in_use"],
        size: { bytes: 10, dependencyBytes: 0, computedAtMs: 1, pending: false },
      }),
      entry({
        name: "b",
        statuses: ["missing"],
        size: { bytes: null, dependencyBytes: null, computedAtMs: null, pending: false },
      }),
      entry({ name: "c", statuses: ["idle", "unpushed"], lastUsedAtMs: 99 }),
    ];
    expect(rows.filter((row) => matchesFilter(row, "attention")).map((row) => row.name)).toEqual([
      "b",
      "c",
    ]);
    expect(rows.filter((row) => matchesFilter(row, "in_use")).map((row) => row.name)).toEqual([
      "a",
    ]);
    expect(sortWorktrees(rows, "size").map((row) => row.name)).toEqual(["c", "a", "b"]);
    expect(sortWorktrees(rows, "last_used")[0]!.name).toBe("c");
    expect(totalBytes(rows)).toBe(1034);
    expect(knownStatuses(entry({ statuses: ["idle", "future_status"] }))).toEqual(["idle"]);
  });

  it("merges pushed sizes into matching rows only", () => {
    const rows = [entry({ path: "/a" }), entry({ path: "/b" })];
    const size = { bytes: 5, dependencyBytes: 1, computedAtMs: 2, pending: false };
    const merged = applyWorktreeSizes(rows, { sizes: [{ path: "/b", size }] });
    expect(merged?.[1]!.size).toEqual(size);
    expect(merged?.[0]).toBe(rows[0]);
    expect(applyWorktreeSizes(rows, { sizes: [{ path: "/zzz", size }] })).toBeNull();
    expect(applyWorktreeSizes(rows, { listChanged: true })).toBeNull();
  });
});
