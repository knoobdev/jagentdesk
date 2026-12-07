import type {
  FigcraftFigmaComment,
  FigcraftFigmaViewer,
} from "@jagentdesk/protocol/figcraft/rpc-schemas";
import { describe, expect, it } from "vitest";
import { avatarRow, bridgeParams, commentThreads, onOpenPage, unreadCount } from "./presence";

// Spec 48.2e: the avatar row, what FigCraft is asked to draw on the open page, comment threads.

function viewer(id: string, name: string, pageName: string | null): FigcraftFigmaViewer {
  return {
    id,
    name,
    initials: name.slice(0, 1),
    color: "#e5484d",
    pageId: pageName ? `0:${id}` : null,
    pageName,
    cursor: { x: 1, y: 2 },
    viewport: { x: 0, y: 0, width: 100, height: 50 },
    selectionPaths: [[["Card", 0]]],
  };
}

function comment(id: string, extra: Partial<FigcraftFigmaComment> = {}): FigcraftFigmaComment {
  return {
    id,
    author: "Ada Lovelace",
    message: id,
    nodeId: null,
    createdAt_ms: Number(id.replace(/\D/g, "")) * 1000,
    resolved: false,
    parentId: null,
    orderId: null,
    pageName: "Page one",
    x: 10,
    y: 20,
    ...extra,
  };
}

describe("avatar row", () => {
  it("shows at most four people and counts the rest", () => {
    const six = ["F", "E", "D", "C", "B", "A"].map((name, i) => viewer(String(i + 1), name, null));
    const row = avatarRow(six);
    expect(row.shown.map((entry) => entry.name)).toEqual(["A", "B", "C", "D"]);
    expect(row.more).toBe(2);
    expect(avatarRow(six.slice(0, 3)).more).toBe(0);
  });
});

describe("the bridge to FigCraft", () => {
  it("draws only the people on the open page, with their cursor, viewport and selection", () => {
    const params = bridgeParams({
      viewers: [viewer("501", "Ada", "Page one"), viewer("502", "Ben", "Page two")],
      openPage: "Page one",
      threads: [],
      showResolved: false,
      activeThread: null,
      pinColor: "#7b61ff",
    });
    expect(params.peers).toEqual([
      {
        client: 501,
        name: "Ada",
        color: "#e5484d",
        cursor: [1, 2],
        viewport: [0, 0, 100, 50],
        selection: [[["Card", 0]]],
      },
    ]);
    expect(onOpenPage(viewer("1", "x", null), "Page one")).toBe(true);
  });

  it("pins the open page's threads, by layer path or point, resolved ones only when asked", () => {
    const threads = commentThreads([
      comment("c1", { nodePath: [["Card", 0]], offsetX: 4, offsetY: 5, orderId: "1" }),
      comment("c2", { resolved: true }),
      comment("c3", { pageName: "Page two" }),
      comment("c4", { x: null, y: null }),
    ]);
    const input = {
      viewers: [],
      openPage: "Page one",
      threads,
      activeThread: "c1",
      pinColor: "#7b61ff",
    };
    const open = bridgeParams({ ...input, showResolved: false });
    expect(open.pins).toEqual([
      {
        id: "c1",
        label: "1",
        color: "#7b61ff",
        resolved: false,
        active: true,
        path: [["Card", 0]],
        offset: [4, 5],
      },
    ]);
    const all = bridgeParams({ ...input, showResolved: true });
    expect(all.pins.map((pin) => pin.id).sort()).toEqual(["c1", "c2"]);
    expect(all.pins.find((pin) => pin.id === "c2")).toMatchObject({ at: [10, 20], label: "AL" });
  });
});

describe("comment threads", () => {
  it("groups replies under their thread, newest activity first, and counts what is new", () => {
    const comments = [
      comment("c1"),
      comment("c2", { parentId: "c1" }),
      comment("c3"),
      comment("c9", { parentId: "c1" }),
      comment("c5", { parentId: "gone" }),
    ];
    const threads = commentThreads(comments);
    expect(threads.map((thread) => thread.root.id)).toEqual(["c1", "c5", "c3"]);
    expect(threads[0].replies.map((reply) => reply.id)).toEqual(["c2", "c9"]);
    expect(unreadCount(comments, 3000)).toBe(2);
  });
});
