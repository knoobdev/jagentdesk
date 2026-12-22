import { niceScale, numericValue, stackSeries, type Segment } from "./chartMath";

export type Point = readonly [number, number];
export type Mark = { points: Point[]; color: string; fill?: number; stroke?: number; dots?: number };
export type Kind = "line" | "area" | "scatter" | "bar";
export type Sample = { index: number; x: number };

// Keep the original row ID even for repeated or out-of-order scatter coordinates.
export function samples(kind: Kind, labels: string[], values: (number | null)[][]): Sample[] {
  const rows: Sample[] = [];
  labels.forEach((label, index) => {
    const x = kind === "scatter" ? numericValue(label) : index;
    if (x === null || (kind === "scatter" && !values.some((v) => v[index] != null))) return;
    rows.push({ index, x });
  });
  return kind === "scatter" ? rows.sort((a, b) => a.x - b.x) : rows;
}

export function zoomRange(count: number, size: number, focus: number) {
  const length = Math.min(count, Math.max(2, Math.round(size)));
  const start = Math.max(0, Math.min(count - length, focus - Math.floor(length / 2)));
  return { start, end: start + length };
}

const EXACT = new Intl.NumberFormat("en-US", { maximumFractionDigits: 14 });
const COMPACT = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

/** Full value with thousands grouping, for readouts and tooltips. Not rounded to two places: that hides process deviations. */
export function numberLabel(n: number): string {
  return EXACT.format(Number(n.toPrecision(14)));
}

/** Short form for axis ticks and range labels: 12,500 reads 12.5K from 10,000 up. */
export function axisLabel(n: number): string {
  return Math.abs(n) >= 10000 ? COMPACT.format(n) : numberLabel(n);
}

export function axis(min: number, max: number, zero: boolean) {
  if (min === max && !zero) {
    const pad = Math.abs(min) * 0.05 || 1;
    min -= pad;
    max += pad;
  }
  if (min === 0 && max === 0) max = 1;
  // Guard against overflowing the tick range or underflowing its step.
  if (!Number.isFinite(max - min) || Math.max(Math.abs(min), Math.abs(max)) > 1e307 || (max - min) / 5 === 0)
    return null;
  const scale = niceScale(min, max, 5, zero);
  if (!(scale.max > scale.min) || !Number.isFinite(scale.max - scale.min)) return null;
  return scale;
}

// Retain both ends and local extrema in each dense pixel column. Never merge
// across a missing value, and keep the full-resolution rows for inspection.
function thin(run: number[], xs: number[], segments: (Segment | null)[]) {
  if (run.length <= 400) return run;
  const out: number[] = [];
  for (let start = 0; start < run.length;) {
    let end = start,
      low = start,
      high = start;
    while (end + 1 < run.length && Math.floor(xs[run[end + 1]]) === Math.floor(xs[run[start]])) {
      end++;
      if (segments[run[end]]!.to < segments[run[low]]!.to) low = end;
      if (segments[run[end]]!.to > segments[run[high]]!.to) high = end;
    }
    for (const i of new Set([start, Math.min(low, high), Math.max(low, high), end])) out.push(run[i]);
    start = end + 1;
  }
  return out;
}

export function plot(
  kind: Kind,
  rows: Sample[],
  values: (number | null)[][],
  colors: string[],
  stacked: boolean,
  width: number,
  height: number,
) {
  const stack = stacked && (kind === "area" || kind === "bar");
  const data = values.map((v) => rows.map((r) => v[r.index] ?? null));
  const layers = stack
    ? stackSeries(data)
    : data.map((v) => v.map((to) => (to == null ? null : { from: 0, to, outer: true })));
  let min = Infinity,
    max = -Infinity;
  for (const layer of layers)
    for (const s of layer)
      if (s) {
        min = Math.min(min, s.to);
        max = Math.max(max, s.to);
      }
  if (min > max) return null;
  const scale = axis(min, max, kind === "bar" || kind === "area");
  if (!scale) return null;
  const y = (v: number) => height * Math.min(1, Math.max(0, 1 - (v - scale.min) / (scale.max - scale.min)));
  const left = rows[0].x,
    span = rows[rows.length - 1].x - left;
  if (!Number.isFinite(span)) return null;
  const slot = width / rows.length;
  const xs = rows.map(({ x }, i) =>
    kind === "bar" ? slot * (i + 0.5) : span ? ((x - left) / span) * width : width / 2,
  );
  const fills: Mark[] = [],
    strokes: Mark[] = [];
  const positions = layers.map((layer, index) => {
    const color = colors[index];
    const ys = layer.map((v) => (v == null ? null : y(v.to)));
    const point = (i: number): Point => [xs[i], ys[i]!];
    if (kind === "scatter") {
      strokes.push({ color, dots: 3.5, points: ys.flatMap((v, i) => (v == null ? [] : [point(i)])) });
    } else if (kind === "bar") {
      const bar = (slot * 0.76) / (stack ? 1 : layers.length);
      layer.forEach((s, i) => {
        if (!s || s.to === s.from) return;
        const x = xs[i] - slot * 0.38 + (stack ? 0 : index * bar);
        fills.push({
          color,
          fill: 1,
          points: [
            [x, y(s.from)],
            [x, y(s.to)],
            [x + bar, y(s.to)],
            [x + bar, y(s.from)],
          ],
        });
      });
    } else {
      let run: number[] = [];
      const flush = () => {
        if (!run.length) return;
        const ids = thin(run, xs, layer);
        const points = ids.map(point);
        if (kind === "area" && ids.length > 1) {
          const base = ids.map((i): Point => [xs[i], y(layer[i]!.from)]).reverse();
          fills.push({ points: [...points, ...base], color, fill: stack ? 0.42 : 0.18 });
        }
        strokes.push({ points, color, stroke: 2.25, dots: ids.length === 1 || rows.length * 13 < width ? 3 : 0 });
        run = [];
      };
      layer.forEach((s, i) => {
        if (s) run.push(i);
        else flush();
      });
      flush();
    }
    return ys;
  });
  return { marks: [...fills, ...strokes], xs, positions, ticks: scale.ticks.map((v) => ({ value: v, y: y(v) })) };
}

export function pickRow(xs: number[], positions: (number | null)[][], x: number, y: number, scatter: boolean) {
  let best = Infinity,
    row = 0;
  xs.forEach((px, i) => {
    const dx = (px - x) ** 2;
    if (dx >= best) return;
    if (!scatter) {
      best = dx;
      row = i;
      return;
    }
    for (const series of positions) {
      const py = series[i];
      if (py == null) continue;
      const distance = dx + (py - y) ** 2;
      if (distance < best) {
        best = distance;
        row = i;
      }
    }
  });
  return row;
}

// Native clients have no SVG module. Fill polygons with even-odd scanlines;
// rectangles (bars) take a single view instead of one per scanline.
export function bands(points: Point[]) {
  const rects: { left: number; top: number; width: number; height: number }[] = [];
  if (
    points.length === 4 &&
    points[0][0] === points[1][0] &&
    points[2][0] === points[3][0] &&
    points[0][1] === points[3][1] &&
    points[1][1] === points[2][1]
  ) {
    const [[x, a], [, b], [x2]] = points;
    return [{ left: Math.min(x, x2), top: Math.min(a, b), width: Math.abs(x2 - x), height: Math.abs(a - b) }];
  }
  const lines = new Map<number, number[]>();
  points.forEach(([x, y], i) => {
    const [u, v] = points[(i + 1) % points.length];
    for (let top = Math.ceil(Math.min(y, v) - 0.5); top + 0.5 < Math.max(y, v); top++) {
      const line = lines.get(top) ?? [];
      line.push(x + ((top + 0.5 - y) * (u - x)) / (v - y));
      lines.set(top, line);
    }
  });
  for (const [top, line] of lines) {
    line.sort((a, b) => a - b);
    for (let i = 1; i < line.length; i += 2)
      rects.push({ left: line[i - 1], top, width: line[i] - line[i - 1], height: 1 });
  }
  return rects;
}
