import { describe, expect, it } from "vitest";
import { parseFlowchart } from "./flowchart";
import {
  EDGE_LABEL_FONT,
  EDGE_LABEL_PADDING,
  layoutFlowchart,
  layoutSequence,
  measureEdgeLabel,
  measureNode,
  nodeLineLimit,
  textWidth,
} from "./layout";

function draw(source: string) {
  const chart = parseFlowchart(source);
  if (!chart) throw new Error("Expected a flowchart");
  expect(chart.skipped).toEqual([]);
  const layout = layoutFlowchart(chart);
  for (const edge of layout.edges) {
    for (const segment of edge.segments) {
      const context = `${edge.from} -> ${edge.to}`;
      expect(segment.x, context).toBeGreaterThanOrEqual(0);
      expect(segment.y, context).toBeGreaterThanOrEqual(0);
      expect(segment.x + segment.width, context).toBeLessThanOrEqual(layout.width);
      expect(segment.y + segment.height, context).toBeLessThanOrEqual(layout.height);
    }
  }
  return layout;
}

describe("flowchart lane routing", () => {
  it("keeps the chat diagram's four long edges close to the node band", () => {
    const layout = draw(`flowchart TD
 A[用户] --> B[Chat Client]
 B --> C[Application server]
 P[UI 组件协议与提示词] --> C
 C --> D[LLM Provider]
 D --> E[Streaming Response]
 E --> B
 B --> F[Message Parser]
 F --> G[Markdown Renderer]
 F --> H[UI Runtime]
 H --> I[组件库]
 I --> J[交互事件]
 J -->|本地计算| H
 J -->|提交结果| C`);
    expect(layout.nodes).toHaveLength(11);
    expect(layout.edges).toHaveLength(13);
    const right = Math.max(...layout.nodes.map((node) => node.x + node.width));
    const lanes = layout.edges
      .filter((edge) => edge.segments.length === 5)
      .map((edge) => edge.segments[2].x)
      .sort((a, b) => a - b);
    expect(new Set(lanes).size).toBe(4);
    expect(lanes[0]).toBeGreaterThan(right);
    expect(lanes[0] - right).toBeLessThanOrEqual(lanes[1] - lanes[0]);
  });

  it.each([
    ["TD", "down", "up"],
    ["TB", "down", "up"],
    ["BT", "up", "down"],
    ["LR", "right", "left"],
    ["RL", "left", "right"],
  ])("routes %s skips and returns into the facing side of the target", (dir, forward, backward) => {
    const layout = draw(`flowchart ${dir}\n A --> B\n B --> C\n A --> C\n C --> A`);
    expect(layout.edges).toHaveLength(4);
    for (const [index, direction] of [[2, forward], [3, backward]] as const) {
      const edge = layout.edges[index];
      const target = layout.nodes.find((node) => node.id === edge.to)!;
      expect(edge.segments).toHaveLength(5);
      expect(edge.arrowAt).toEqual({
        direction,
        x: target.x + (direction === "left" ? target.width : direction === "right" ? 0 : target.width / 2),
        y: target.y + (direction === "up" ? target.height : direction === "down" ? 0 : target.height / 2),
      });
    }
  });

  it("leaves space for a wide shortcut label next to the middle node", () => {
    const layout = draw(`flowchart TD
 A --> B
 B --> C
 A -->|a reasonably long shortcut label| C`);
    const label = layout.edges[2].labelAt!;
    const middle = layout.nodes.find((node) => node.id === "B")!;
    expect(label.x - label.width / 2).toBeGreaterThan(middle.x + middle.width);
    expect(label.x + label.width / 2).toBeLessThanOrEqual(layout.width);
  });

  it.each(["BT", "RL"])("turns clear of a larger %s sibling on both exits and entries", (dir) => {
    const layout = draw(`flowchart ${dir}
 A --> B
 B --> C
 C --> D
 A --> D
 D --> A
 X[wide sibling<br>line2<br>line3<br>line4] --> B`);
    const sibling = layout.nodes.find((node) => node.id === "X")!;
    const bypasses = layout.edges.filter((edge) => edge.segments.length === 5);
    expect(bypasses).toHaveLength(2);
    for (const edge of bypasses) {
      for (const s of edge.segments) {
        const intersects =
          s.x < sibling.x + sibling.width &&
          s.x + s.width > sibling.x &&
          s.y < sibling.y + sibling.height &&
          s.y + s.height > sibling.y;
        expect(intersects, `${edge.from} -> ${edge.to}`).toBe(false);
      }
    }
  });
});

/** Node labels render at 12px; a CJK glyph is one em wide at that size. */
const EM = 12;
/** The renderer pads node text by 8px on each side inside the box. */
const NODE_TEXT_INSET = 16;

const box = (label: string) => measureNode({ id: "n", label, shape: "rect" });
/** Width the label's text gets inside its rendered box. */
const textRoom = (label: string) => box(label).width - NODE_TEXT_INSET;

describe("measureNode", () => {
  it("gives every CJK glyph a full em", () => {
    const line = "去掉误报、文档、风格";
    expect(textRoom(line)).toBeGreaterThanOrEqual(line.length * EM);
  });

  it("fits Japanese, Korean and full-width punctuation and letters", () => {
    for (const line of ["レビュー結果を確認する", "검토 결과를 확인합니다", "全角：ＡＢＣ１２３！？", "（括弧）「引用」"]) {
      const wide = [...line].filter((ch) => ch !== " ").length;
      expect(textRoom(line), line).toBeGreaterThanOrEqual(wide * EM);
    }
  });

  it("counts doubled dashes and ellipses as full-width", () => {
    const line = "中文——破折号……省略号";
    expect(textRoom(line)).toBeGreaterThanOrEqual([...line].length * EM);
  });

  it("sizes mixed Chinese and English by each part", () => {
    const mixed = "中英混排 Review the OCR 结果";
    const cjk = 6;
    const latin = [...mixed].length - cjk;
    expect(textRoom(mixed)).toBeGreaterThanOrEqual(cjk * EM + latin * EM * 0.6);
    // Neither all-narrow nor all-wide.
    expect(box(mixed).width).toBeLessThan([...mixed].length * EM);
  });

  it("sizes a multi-line node by its longest line and stacks every line", () => {
    const label = "1 分拣\n去掉误报、文档、风格\n缺陷类按根因合并";
    const single = box("去掉误报、文档、风格");
    const multi = box(label);
    expect(multi.width).toBe(single.width);
    expect(multi.height).toBe(3 * 17 + 20);
  });

  it("keeps English node sizes as they were", () => {
    expect(box("Short")).toEqual({ width: 64, height: 37 });
    expect(box("Review findings")).toEqual({ width: 136, height: 37 });
    expect(box("English only: Review findings\nMerge duplicates by root cause\nAsk before closing")).toEqual({
      width: 244,
      height: 71,
    });
  });
});

describe("nodeLineLimit", () => {
  it("lets every written line show, plus one for a wrap", () => {
    expect(nodeLineLimit("one")).toBe(2);
    expect(nodeLineLimit("1 分拣\n去掉误报、文档、风格\n缺陷类按根因合并")).toBe(4);
  });
});

describe("measureEdgeLabel", () => {
  it("leaves the text more room than its estimate after padding", () => {
    for (const label of ["实际看到被挡住", "全角記号：（括弧）「引用」", "中英混排 mixed label", "ok"]) {
      const room = measureEdgeLabel(label).width - EDGE_LABEL_PADDING * 2;
      expect(room, label).toBeGreaterThan(textWidth(label, EDGE_LABEL_FONT));
    }
  });
});

describe("layoutFlowchart with CJK labels", () => {
  it("fits every node of the review-flow chart", () => {
    const chart = parseFlowchart(
      [
        "flowchart TD",
        '  A["所有来源的发现<br/>OCR、内审、Copilot、人工"] --> B["1 分拣<br/>去掉误报、文档、风格<br/>缺陷类按根因合并"]',
        '  B --> C{"2 核实<br/>会不会真的发生"}',
        '  C -->|复现了| D{"3 值不值得改"}',
        '  C -->|实际看到被挡住| N["不修<br/>附证据"]',
        '  C -->|证明不了| U["没证实<br/>不修也不驳回"]',
        '  D -->|值得| F["4 修<br/>先有会失败的用例<br/>按根因整体改"]',
        "  D -->|不值得| N",
      ].join("\n"),
    );
    const layout = layoutFlowchart(chart);
    for (const node of layout.nodes) {
      const lines = node.label.split("\n");
      expect(node.height, node.id).toBeGreaterThanOrEqual(lines.length * 17);
      for (const line of lines) {
        expect(node.width - NODE_TEXT_INSET, `${node.id}: ${line}`).toBeGreaterThanOrEqual(textWidth(line, EM));
      }
    }
    const blocked = layout.edges.find((edge) => edge.label === "实际看到被挡住");
    expect(blocked?.labelAt?.width).toBeGreaterThan(textWidth("实际看到被挡住", EDGE_LABEL_FONT) + EDGE_LABEL_PADDING * 2);
  });
});

describe("layoutSequence with CJK participants", () => {
  it("widens a column to its CJK label", () => {
    const { columns } = layoutSequence({
      participants: [
        { id: "a", label: "客户端", actor: false },
        { id: "b", label: "支付网关服务器集群节点", actor: false },
      ],
      events: [],
    });
    expect(columns[1].width).toBeGreaterThanOrEqual(11 * EM);
  });
});

describe("edge label separation", () => {
  const overlaps = (a: { x: number; y: number; width: number; height: number }, b: typeof a) =>
    Math.abs(a.x - b.x) < (a.width + b.width) / 2 && Math.abs(a.y - b.y) < (a.height + b.height) / 2;
  const labels = (source: string) => {
    const chart = parseFlowchart(source);
    if (!chart) throw new Error("Expected a flowchart");
    return layoutFlowchart(chart).edges.flatMap((e) => (e.labelAt ? [e.labelAt] : []));
  };
  const clear = (list: ReturnType<typeof labels>) =>
    list.every((a, i) => list.every((b, j) => i === j || !overlaps(a, b)));

  it("keeps opposite edges' labels apart", () => {
    const list = labels("flowchart TD\n A -->|going out| B\n B -.->|coming back| A");
    expect(list).toHaveLength(2);
    expect(clear(list)).toBe(true);
  });

  it("keeps sibling labels in one gap apart, in both directions", () => {
    const body = " D -->|first label here| W\n W -->|second label here| D\n D -->|third label here| P";
    expect(clear(labels(`flowchart TD\n${body}`))).toBe(true);
    expect(clear(labels(`flowchart LR\n${body}`))).toBe(true);
  });

  it("leaves a lone label at the midpoint", () => {
    const [only] = labels("flowchart TD\n A -->|x| B");
    const chart = parseFlowchart("flowchart TD\n A --> B")!;
    const nodes = layoutFlowchart(chart).nodes;
    expect(only.y).toBeCloseTo((nodes[0].y + nodes[0].height + nodes[1].y) / 2);
  });
});
