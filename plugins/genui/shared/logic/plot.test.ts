import { describe, expect, it } from "vitest";
import { axis, axisLabel, bands, numberLabel, pickRow, plot, samples, zoomRange, type Kind } from "./plot";

function draw(kind: Kind, values: (number | null)[][], stacked = false, labels = values[0].map((_, i) => String(i))) {
  return plot(kind, samples(kind, labels, values), values, ["blue", "green"], stacked, 300, 160);
}

describe("Chart geometry", () => {
  it("keeps the 0.004 offset visible across both series without rounding the readout", () => {
    const p = [1.85, 1.852, 1.854, 1.857, 1.859, 1.86];
    const real = p.map((v) => v + 0.004);
    const m = draw("line", [p, real])!;
    expect(numberLabel(real[2])).toBe("1.858");
    expect(m.marks.map((s) => s.points.length)).toEqual([6, 6]);
    const deltas = m.positions[0].map((y, i) => y! - m.positions[1][i]!);
    expect(deltas[0]).toBeGreaterThan(20);
    deltas.forEach((d) => expect(d).toBeCloseTo(deltas[0]));
    expect(pickRow(m.xs, m.positions, 121, 12, false)).toBe(2);
  });
  it("does not bridge gaps, drop single points, or make missing values zero", () => {
    const m = draw("line", [[-1, -1, null, -1, null, -1]])!;
    expect(m.marks.map((s) => s.points.length)).toEqual([2, 1, 1]);
    expect(m.marks[2].dots).toBeGreaterThan(0);
    expect(m.positions[0][2]).toBeNull();
    expect(draw("line", [[null]])).toBeNull();
    expect(draw("line", [[]])).toBeNull();
    expect(draw("line", [[0]])!.xs).toEqual([150]);
    expect(axis(0, 0, true)?.max).toBeGreaterThan(0);
    expect(axis(0, Number.MIN_VALUE, true)).toBeNull();
    expect(axis(0, Number.MAX_VALUE, true)).toBeNull();
  });
  it("uses numeric scatter coordinates, preserves paired rows and selects coincident x by y", () => {
    const values = [[5, 2, 7, null, 4, 3]];
    const rows = samples("scatter", ["10", "1", "1", "12", "invalid", "0"], values);
    expect(rows.map((r) => r.index)).toEqual([5, 1, 2, 0]);
    const m = plot("scatter", rows, values, ["blue"], false, 300, 160)!;
    expect(m.xs).toEqual([0, 30, 30, 300]);
    expect(m.marks[0].stroke).toBeUndefined();
    expect(pickRow(m.xs, m.positions, 30, m.positions[0][2]!, true)).toBe(2);
  });
  it("stacks areas against the previous trace and separates signed bar stacks", () => {
    const m = draw(
      "area",
      [
        [2, 4],
        [2, 1],
      ],
      true,
    )!;
    expect(m.marks[1].points.slice(2).map((p) => p[1])).toEqual([...m.positions[0]].reverse());
    const b = draw(
      "bar",
      [
        [-3, 1],
        [2, 2],
      ],
      true,
    )!;
    const zero = b.ticks.find((t) => t.value === 0)!.y;
    expect(b.positions[0][0]).toBeGreaterThan(zero);
    expect(b.positions[1][0]).toBeLessThan(zero);
    expect(b.marks[2].points[0][1]).toBe(zero);
  });
  it("keeps spikes and exact readouts when there are many more points than pixels", () => {
    const v = Array(12000).fill(1);
    v[3022] = 101;
    v[3023] = -100;
    const m = draw("line", [v])!;
    expect(m.marks[0].points.length).toBeLessThan(1300);
    for (const i of [0, 3022, 3023, 11999]) expect(m.marks[0].points).toContainEqual([m.xs[i], m.positions[0][i]]);
    expect(m.xs).toHaveLength(v.length);
  });
  it("clamps zoom at both edges", () => {
    expect(zoomRange(6, 3, 0)).toEqual({ start: 0, end: 3 });
    expect(zoomRange(6, 3, 5)).toEqual({ start: 3, end: 6 });
    expect(zoomRange(1, 2, 0)).toEqual({ start: 0, end: 1 });
  });
  it("fills native rectangles and polygons without SVG", () => {
    expect(
      bands([
        [1, 4],
        [1, 1],
        [3, 1],
        [3, 4],
      ]),
    ).toEqual([{ left: 1, top: 1, width: 2, height: 3 }]);
    expect(
      bands([
        [0, 0],
        [2, 0],
        [0, 2],
      ]).map((r) => r.width),
    ).toEqual([1.5, 0.5]);
  });
});

describe("number labels", () => {
  it("groups thousands and keeps precision in readouts", () => {
    expect(numberLabel(1234567.891)).toBe("1,234,567.891");
    expect(numberLabel(1.858)).toBe("1.858");
    expect(numberLabel(0.1 + 0.2)).toBe("0.3");
  });
  it("shortens large axis values and keeps small ones exact", () => {
    expect(axisLabel(2500000)).toBe("2.5M");
    expect(axisLabel(12500)).toBe("12.5K");
    expect(axisLabel(-30000)).toBe("-30K");
    expect(axisLabel(9500)).toBe("9,500");
    expect(axisLabel(0.25)).toBe("0.25");
  });
});
