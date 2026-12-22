import { describe, expect, it } from "vitest";
import { layoutSequence, SEQUENCE_MARKER_SIZE } from "./layout";
import { parseSequence } from "./sequence";

describe("sequence message layout", () => {
  it.each([
    ["A->>A: 保存当前设备和会话状态", 0],
    ["A->>B: Connect\nB->>B: Save session state", 1],
    ["A->>B: Connect\nA->>A: Save", 0],
  ] as const)(
    "keeps the label and loop on the canvas for %s",
    (source, index) => {
      const { columns, rows, width } = layoutSequence(parseSequence(`sequenceDiagram\n${source}`)!);
      const row = rows.at(-1)!;
      if (row.kind !== "message") throw new Error("Expected a self-message");
      expect(row.self).toBe(true);
      expect(row.width).toBeGreaterThanOrEqual(columns[index].width);
      expect(row.left).toBeGreaterThanOrEqual(0);
      expect(row.left + row.width).toBeLessThanOrEqual(width);
      expect(row.left + row.lineLeft).toBe(columns[index].centerX);
      expect(row.lineLeft + row.lineWidth).toBeLessThanOrEqual(row.width);
    },
  );
});

it.each([
  ["A->>B", "solid", "filled", true],
  ["B-->>A", "dashed", "filled", false],
  ["A->>A", "solid", "filled", false],
  ["B-)A", "solid", "async", false],
  ["A--)B", "dashed", "async", true],
  ["A-xB", "solid", "cross", true],
  ["B--xA", "dashed", "cross", false],
  ["A->B", "solid", "none", true],
  ["B-->A", "dashed", "none", false],
] as const)("routes %s to the receiving lifeline", (message, style, arrow, pointsRight) => {
  const diagram = parseSequence(`sequenceDiagram\nparticipant A\nparticipant B\n${message}: test`)!;
  const { rows, columns } = layoutSequence(diagram);
  const row = rows[0];
  if (row.kind !== "message") throw new Error("Expected a message");
  expect(row).toMatchObject({ style, arrow, pointsRight });
  const endpoint = row.left + row.lineLeft + (row.pointsRight ? row.lineWidth : 0);
  expect(endpoint).toBe(columns.find((column) => column.id === message.slice(-1))!.centerX);
});

it.each([
  ["A-xB", 1],
  ["B--xA", 0],
  ["A-xA", 0],
  ["B--xB", 1],
  ["A->>B", 1],
  ["B-->>A", 0],
] as const)("aligns the cross center or arrow tip with the receiver for %s", (message, receiver) => {
  const diagram = parseSequence(`sequenceDiagram\nparticipant A\nparticipant B\n${message}: test`)!;
  const { rows, columns } = layoutSequence(diagram);
  const row = rows[0];
  if (row.kind !== "message") throw new Error("Expected a message");
  const left = row.left + row.lineLeft + row.markerLeft;
  const target = columns[receiver].centerX;
  if (message.includes("x")) {
    expect(left + SEQUENCE_MARKER_SIZE / 2).toBe(target);
  } else {
    expect(receiver === 1 ? left + SEQUENCE_MARKER_SIZE : left).toBe(target);
  }
});
