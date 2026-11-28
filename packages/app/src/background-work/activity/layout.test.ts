import { describe, expect, test } from "vitest";
import {
  type ActivityProcess,
  CANVAS_PADDING,
  CARD_HEIGHT,
  CARD_WIDTH,
  cardsOverlap,
  fitViewport,
  GAP_X,
  GAP_Y,
  layoutActivityTree,
  orthogonalPath,
  processStatus,
  ROOT_CARD_WIDTH,
  ROOT_PROGRESS_HEIGHT,
  zoomAround,
} from "./layout";

function proc(pid: number, parentPid: number | null, extra: Partial<ActivityProcess> = {}) {
  return {
    pid,
    parentPid,
    name: `p${pid}`,
    executable: "node",
    command: `node p${pid}.js`,
    state: "running",
    exitCode: null,
    cpuPercent: 1,
    memoryBytes: 1024,
    startedAt: "2026-11-29T12:00:00.000Z",
    endedAt: null,
    ...extra,
  } satisfies ActivityProcess;
}

describe("processStatus", () => {
  test("running, waiting, done, failed", () => {
    expect(processStatus(proc(1, null))).toBe("running");
    expect(processStatus(proc(1, null, { waiting: true }))).toBe("waiting");
    expect(processStatus(proc(1, null, { state: "exited", exitCode: 0 }))).toBe("done");
    expect(processStatus(proc(1, null, { state: "exited", exitCode: null }))).toBe("done");
    expect(processStatus(proc(1, null, { state: "exited", exitCode: 2 }))).toBe("failed");
    // A state a newer daemon adds reads as ended.
    expect(processStatus(proc(1, null, { state: "zombie" }))).toBe("done");
  });
});

describe("layoutActivityTree", () => {
  test("parent centred over its children, levels 48 apart, siblings 24 apart", () => {
    const layout = layoutActivityTree([proc(1, null), proc(2, 1), proc(3, 1), proc(4, 2)], {
      rootProgress: true,
    });
    const card = (pid: number) => {
      const found = layout.cards.find((c) => c.kind === "process" && c.process.pid === pid);
      if (!found) throw new Error(`no card ${pid}`);
      return found;
    };
    expect(card(1)).toMatchObject({
      width: ROOT_CARD_WIDTH,
      height: CARD_HEIGHT + ROOT_PROGRESS_HEIGHT,
      y: CANVAS_PADDING,
    });
    expect(card(2).y).toBe(CANVAS_PADDING + CARD_HEIGHT + ROOT_PROGRESS_HEIGHT + GAP_Y);
    expect(card(4).y).toBe(card(2).y + CARD_HEIGHT + GAP_Y);
    expect(card(3).x - (card(2).x + CARD_WIDTH)).toBe(GAP_X);
    const rootCentre = card(1).x + card(1).width / 2;
    const childrenCentre = (card(2).x + card(3).x + CARD_WIDTH) / 2;
    expect(rootCentre).toBeCloseTo(childrenCentre);
    expect(layout.width).toBe(2 * CARD_WIDTH + GAP_X + 2 * CANVAS_PADDING);
    expect(layout.connectors.map((line) => line.key).sort()).toEqual(["p-2", "p-3", "p-4"]);
  });

  test("more than six children collapse into +N more until expanded", () => {
    const children = Array.from({ length: 9 }, (_, index) => proc(10 + index, 1));
    const collapsed = layoutActivityTree([proc(1, null), ...children]);
    const more = collapsed.cards.find((card) => card.kind === "more");
    expect(more).toMatchObject({ kind: "more", parentPid: 1, hidden: 3 });
    // The fold comes first, left of the children it stands for.
    const firstChild = collapsed.cards.find((card) => card.y > CANVAS_PADDING);
    expect(firstChild?.kind).toBe("more");
    expect(collapsed.cards.filter((card) => card.kind === "process")).toHaveLength(7);
    const expanded = layoutActivityTree([proc(1, null), ...children], { expanded: new Set([1]) });
    expect(expanded.cards.some((card) => card.kind === "more")).toBe(false);
    expect(expanded.cards).toHaveLength(10);
  });

  test("the oldest exited children fold first; running ones stay", () => {
    const ended = (pid: number, at: string) =>
      proc(pid, 1, { state: "exited", exitCode: 0, endedAt: at });
    const children = [
      ended(10, "2026-11-29T12:00:01.000Z"),
      ended(11, "2026-11-29T12:00:02.000Z"),
      ended(12, "2026-11-29T12:00:03.000Z"),
      ended(13, "2026-11-29T12:00:04.000Z"),
      ended(14, "2026-11-29T12:00:05.000Z"),
      ended(15, "2026-11-29T12:00:06.000Z"),
      proc(16, 1),
      proc(17, 1),
    ];
    const { cards } = layoutActivityTree([proc(1, null), ...children]);
    const shown = cards
      .filter((card) => card.kind === "process" && !card.isRoot)
      .map((card) => (card.kind === "process" ? card.process.pid : 0));
    expect(shown).toEqual([12, 13, 14, 15, 16, 17]);
  });

  test("no two cards overlap in a wide, deep tree", () => {
    const processes: ActivityProcess[] = [proc(1, null)];
    let pid = 2;
    for (let a = 0; a < 4; a++) {
      const parent = pid++;
      processes.push(proc(parent, 1));
      for (let b = 0; b < a + 1; b++) {
        const child = pid++;
        processes.push(proc(child, parent));
        for (let c = 0; c < 2; c++) processes.push(proc(pid++, child));
      }
    }
    const { cards } = layoutActivityTree(processes, { rootProgress: true });
    for (let i = 0; i < cards.length; i++) {
      for (let j = i + 1; j < cards.length; j++) {
        expect(cardsOverlap(cards[i], cards[j])).toBe(false);
      }
    }
  });

  test("a process whose parent is missing hangs from the root; running lines draw last", () => {
    const layout = layoutActivityTree([
      proc(1, null),
      proc(2, 1, { state: "exited", exitCode: 0 }),
      proc(3, 99),
    ]);
    expect(layout.connectors.map((line) => [line.key, line.status])).toEqual([
      ["p-2", "done"],
      ["p-3", "running"],
    ]);
  });

  test("no root, no layout", () => {
    expect(layoutActivityTree([])).toEqual({ cards: [], connectors: [], width: 0, height: 0 });
  });
});

describe("orthogonalPath", () => {
  test("straight down when aligned; two rounded corners otherwise", () => {
    expect(orthogonalPath({ x: 10, y: 0 }, { x: 10, y: 48 })).toBe("M 10 0 V 48");
    expect(orthogonalPath({ x: 100, y: 0 }, { x: 20, y: 48 })).toBe(
      "M 100 0 V 16 Q 100 24 92 24 H 28 Q 20 24 20 32 V 48",
    );
  });
});

describe("viewport", () => {
  test("fit scales down to the view, never below 50 % or above 100 %", () => {
    expect(fitViewport({ width: 1000, height: 400 }, { width: 500, height: 400 })).toEqual({
      scale: 0.5,
      x: 0,
      y: 100,
    });
    expect(fitViewport({ width: 200, height: 100 }, { width: 400, height: 300 }).scale).toBe(1);
    expect(fitViewport({ width: 4000, height: 100 }, { width: 400, height: 300 }).scale).toBe(0.5);
  });

  test("zoom keeps the focus point still and stays within 50–200 %", () => {
    const view = zoomAround({ scale: 1, x: 0, y: 0 }, 2, { x: 100, y: 50 });
    expect(view).toEqual({ scale: 2, x: -100, y: -50 });
    expect(zoomAround(view, 4, { x: 0, y: 0 }).scale).toBe(2);
    expect(zoomAround(view, 0.1, { x: 0, y: 0 }).scale).toBe(0.5);
  });
});
