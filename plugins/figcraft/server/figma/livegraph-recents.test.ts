import { describe, expect, it } from "vitest";
import { RECENTS_VIEW, RecentsCollector } from "./livegraph-recents.js";

// The Recents view's rows in the shape a real figma.com LiveGraph socket sent them (fcr2/fcreal,
// 2026-12-06): keys and nesting as captured, made-up ids, names and times.

const USER = "1000000000000000001";
const PLAN = "00000000-0000-4000-8000-0000000000aa";
const viewKey = JSON.stringify([
  RECENTS_VIEW,
  { firstPageSize: 25, planId: PLAN, resourceTypes: ["file", "repo", "prototype"] },
]);

function recent(id: string, key: string, actionAt: string, isActive = true) {
  return {
    UserRecentResource: {
      queries: {
        [JSON.stringify(["User", "recentResourcesWithoutBranchesByPlan", [25], [USER]])]: {
          initial: {
            [id]: {
              id,
              actionAt,
              userId: USER,
              action: "view",
              resourceType: "file",
              isActive,
              parentRepoIdSnapshot: null,
              planId: PLAN,
            },
          },
          pagination: { start: null, end: null },
        },
      },
      computations: {},
    },
    UserRecentResourceFile: {
      queries: {
        [JSON.stringify(["UserRecentResource", "userRecentResourceFile", [], [id, USER]])]: {
          initial: { [id]: { id, resourceIdOrKey: key, resourceType: "file", userId: USER } },
        },
      },
      computations: {},
    },
  };
}

function file(key: string, name: string, extra: Record<string, unknown> = {}) {
  const computed = (field: string, value: unknown) => [
    JSON.stringify(["File", field, key, { _rootId: key }]),
    { fieldName: field, value },
  ];
  return {
    File: {
      queries: {
        [JSON.stringify(["UserRecentResourceFile", "file", [], [key]])]: {
          initial: {
            [key]: {
              id: key,
              key,
              _name: name,
              folderId: "1",
              teamId: "2",
              updatedAt: "2026-12-01T00:00:00Z",
              trashedAt: null,
              deletedAt: null,
              ...extra,
            },
          },
        },
      },
      computations: Object.fromEntries([
        computed("name", name),
        computed("touchedAt", "2026-12-02T00:00:00Z"),
        computed("signedThumbnailUrl", `https://thumbnails.invalid/${key}.png`),
        computed("editorType", "design"),
      ]),
    },
  };
}

function message(...parts: Record<string, unknown>[]) {
  return {
    messageType: "denormalizedPendingMutations",
    mutations: { [viewKey]: Object.assign({}, ...parts) },
  };
}

describe("Recents over LiveGraph", () => {
  it("lists the recent files newest first with names, times and thumbnails", () => {
    const c = new RecentsCollector();
    expect(c.loaded).toBe(false);
    c.add({ messageType: "viewLoaded", viewName: RECENTS_VIEW, args: {} });
    c.add(
      message(
        recent("r1", "KeyAAAAAAAAAAAAAAAAAAA", "2026-12-05T10:00:00Z"),
        file("KeyAAAAAAAAAAAAAAAAAAA", "Older"),
      ),
    );
    // A second message carries another row (the rows come in several messages).
    c.add(
      message(
        recent("r2", "KeyBBBBBBBBBBBBBBBBBBB", "2026-12-06T10:00:00Z"),
        file("KeyBBBBBBBBBBBBBBBBBBB", "Newest"),
      ),
    );
    expect(c.loaded).toBe(true);
    expect(c.files()).toEqual([
      {
        key: "KeyBBBBBBBBBBBBBBBBBBB",
        name: "Newest",
        lastOpened_ms: Date.parse("2026-12-06T10:00:00Z"),
        lastModified_ms: Date.parse("2026-12-02T00:00:00Z"),
        thumbnailUrl: "https://thumbnails.invalid/KeyBBBBBBBBBBBBBBBBBBB.png",
        editorType: "design",
      },
      expect.objectContaining({ key: "KeyAAAAAAAAAAAAAAAAAAA", name: "Older" }),
    ]);
  });

  it("skips inactive and trashed rows, other views and unreadable messages", () => {
    const c = new RecentsCollector();
    c.add(
      message(
        recent("r1", "KeyCCCCCCCCCCCCCCCCCCC", "2026-12-05T10:00:00Z", false),
        file("KeyCCCCCCCCCCCCCCCCCCC", "Gone"),
      ),
    );
    c.add(
      message(
        recent("r2", "KeyDDDDDDDDDDDDDDDDDDD", "2026-12-05T10:00:00Z"),
        file("KeyDDDDDDDDDDDDDDDDDDD", "Trash", { trashedAt: "2026-12-05T00:00:00Z" }),
      ),
    );
    c.add({
      messageType: "denormalizedPendingMutations",
      mutations: {
        [JSON.stringify(["FilesForTeam", {}])]: file("KeyEEEEEEEEEEEEEEEEEEE", "Elsewhere"),
      },
    });
    c.add({ messageType: "denormalizedPendingMutations", mutations: { "not json": {} } });
    c.add("garbage");
    expect(c.files()).toEqual([]);
  });
});
