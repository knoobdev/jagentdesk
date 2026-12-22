import type { Direction, Flowchart, FlowEdge, FlowNode } from "./flowchart";
import type { ArrowHead, MessageStyle, SequenceDiagram } from "./sequence";

/**
 * Layered layout for a flowchart, computed here rather than in the renderer so
 * the geometry can be tested without mounting anything. React Native has no SVG,
 * so the renderer places plain Views at these coordinates and draws edges as
 * orthogonal segments.
 */

export interface LaidOutNode extends FlowNode {
  layer: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Segment {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LaidOutEdge extends FlowEdge {
  segments: Segment[];
  /** Where the arrowhead sits and which way it points. */
  arrowAt: { x: number; y: number; direction: "up" | "down" | "left" | "right" } | null;
  labelAt: { x: number; y: number; width: number; height: number } | null;
}

export interface FlowLayout {
  direction: Direction;
  nodes: LaidOutNode[];
  edges: LaidOutEdge[];
  width: number;
  height: number;
}

const NODE_FONT = 12;
export const EDGE_LABEL_FONT = 10.5;
const LINE_HEIGHT = 17;
const PADDING_X = 14;
const PADDING_Y = 10;
const MIN_WIDTH = 56;
const LAYER_GAP = 56;
const LABEL_MARGIN = 12;
const NODE_GAP = 22;
const LINE = 1.5;
/** Breadth reserved for each lane an edge that skips a layer runs through. */
const LANE_GAP = 26;

function isWideCodePoint(cp: number): boolean {
  return (
    // Em dash, horizontal bar and ellipsis: Chinese text writes them doubled
    // ("——", "……") and CJK fonts draw them a full em wide.
    cp === 0x2014 ||
    cp === 0x2015 ||
    cp === 0x2026 ||
    (cp >= 0x1100 && cp <= 0x11ff) ||
    (cp >= 0x3130 && cp <= 0x318f) ||
    (cp >= 0xac00 && cp <= 0xd7af) ||
    (cp >= 0x2e80 && cp <= 0x9fff) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    cp >= 0x1f000
  );
}

export function textWidth(text: string, fontSize: number): number {
  let wide = 0;
  let narrow = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    if (isWideCodePoint(cp)) wide += 1;
    else narrow += 1;
  }
  return (wide + narrow * 0.6) * fontSize;
}

/** Horizontal padding the renderer puts around an edge label's text. */
export const EDGE_LABEL_PADDING = 4;
/**
 * Room beyond the estimate. The label renders on one line, so a box that is a
 * pixel short ends the label in an ellipsis instead of wrapping it.
 */
const EDGE_LABEL_SLACK = 6;

export function measureEdgeLabel(label: string): { width: number; height: number } {
  return {
    width: Math.ceil(textWidth(label, EDGE_LABEL_FONT)) + EDGE_LABEL_PADDING * 2 + EDGE_LABEL_SLACK,
    height: 16,
  };
}

/**
 * How many lines the renderer lets a node's label take: every line the label
 * was written with (`<br>` or a newline), plus one in case the font runs wider
 * than the estimate and a line wraps. Fixing this at two cut off the third line
 * of a three-line node.
 */
export function nodeLineLimit(label: string): number {
  return label.split("\n").length + 1;
}

export function measureNode(node: FlowNode): { width: number; height: number } {
  const lines = node.label.split("\n");
  const longest = Math.max(...lines.map((line) => textWidth(line, NODE_FONT)), 0);
  const width = Math.max(MIN_WIDTH, Math.ceil(longest) + PADDING_X * 2);
  const height = lines.length * LINE_HEIGHT + PADDING_Y * 2;
  // A diamond is a square rotated 45 degrees, so its box has to be square too:
  // the rendered corners then touch the box edges exactly, and an edge routed to
  // the box lands on the shape instead of stopping short of it.
  if (node.shape === "diamond") {
    const side = Math.round(Math.max(width, height) * Math.SQRT2 * 0.78);
    return { width: side, height: side };
  }
  if (node.shape === "circle") {
    const side = Math.max(width, height);
    return { width: side, height: side };
  }
  return { width, height };
}

/**
 * Longest-path layering. Back edges are found first and left out of the ranking,
 * so a cycle produces a readable graph instead of an infinite descent.
 */
export function assignLayers(nodes: FlowNode[], edges: FlowEdge[]): Map<string, number> {
  const ids = new Set(nodes.map((node) => node.id));
  const outgoing = new Map<string, string[]>();
  for (const edge of edges) {
    if (!ids.has(edge.from) || !ids.has(edge.to)) continue;
    outgoing.set(edge.from, [...(outgoing.get(edge.from) ?? []), edge.to]);
  }

  const back = new Set<FlowEdge>();
  const state = new Map<string, "open" | "done">();
  const walk = (id: string) => {
    state.set(id, "open");
    for (const next of outgoing.get(id) ?? []) {
      const seen = state.get(next);
      if (seen === "open") {
        for (const edge of edges) if (edge.from === id && edge.to === next) back.add(edge);
        continue;
      }
      if (seen === undefined) walk(next);
    }
    state.set(id, "done");
  };
  for (const node of nodes) if (!state.has(node.id)) walk(node.id);

  const forward = edges.filter((edge) => !back.has(edge) && ids.has(edge.from) && ids.has(edge.to));
  const layer = new Map<string, number>(nodes.map((node) => [node.id, 0]));

  // Relax until stable; the graph is a DAG now, so this settles in at most |V| rounds.
  for (let round = 0; round < nodes.length; round += 1) {
    let moved = false;
    for (const edge of forward) {
      const candidate = (layer.get(edge.from) ?? 0) + 1;
      if (candidate > (layer.get(edge.to) ?? 0)) {
        layer.set(edge.to, candidate);
        moved = true;
      }
    }
    if (!moved) break;
  }
  return layer;
}

/** One barycentre pass: each node drifts toward the average position of its parents. */
export function orderLayers(
  nodes: FlowNode[],
  edges: FlowEdge[],
  layers: Map<string, number>,
): string[][] {
  const depth = Math.max(...[...layers.values()], 0) + 1;
  const rows: string[][] = Array.from({ length: depth }, () => []);
  for (const node of nodes) rows[layers.get(node.id) ?? 0].push(node.id);

  for (let index = 1; index < rows.length; index += 1) {
    const previous = new Map(rows[index - 1].map((id, position) => [id, position]));
    const score = new Map<string, number>();
    for (const id of rows[index]) {
      const parents = edges
        .filter((edge) => edge.to === id && previous.has(edge.from))
        .map((edge) => previous.get(edge.from) as number);
      score.set(id, parents.length > 0 ? parents.reduce((a, b) => a + b, 0) / parents.length : Number.MAX_SAFE_INTEGER);
    }
    const original = new Map(rows[index].map((id, position) => [id, position]));
    rows[index] = [...rows[index]].sort(
      (left, right) =>
        (score.get(left) as number) - (score.get(right) as number) ||
        (original.get(left) as number) - (original.get(right) as number),
    );
  }
  return rows;
}

const horizontal = (direction: Direction) => direction === "LR" || direction === "RL";

export function layoutFlowchart(chart: Flowchart): FlowLayout {
  // Edge labels render on one line; collapse line breaks from `<br>` here so
  // measurement and rendering agree.
  const edges = chart.edges.map((edge) =>
    edge.label ? { ...edge, label: edge.label.replace(/\s*\n\s*/g, " ") } : edge,
  );
  const layers = assignLayers(chart.nodes, edges);
  const rows = orderLayers(chart.nodes, edges, layers);
  const sizes = new Map(chart.nodes.map((node) => [node.id, measureNode(node)]));
  const byId = new Map(chart.nodes.map((node) => [node.id, node]));
  const across = horizontal(chart.direction);

  // "Depth" runs along the flow, "breadth" across it; transposing at the end is
  // what makes LR fall out of the same maths as TD.
  const depthOffsets: number[] = [];
  const depthEnds: number[] = [];
  let depthCursor = 0;
  const rowBreadth = rows.map((row) => {
    const total = row.reduce((sum, id) => {
      const size = sizes.get(id) as { width: number; height: number };
      return sum + (across ? size.height : size.width);
    }, 0);
    return total + Math.max(0, row.length - 1) * NODE_GAP;
  });
  const widestRow = Math.max(...rowBreadth, 0);

  const gaps = rows.map(() => LAYER_GAP);
  for (const edge of edges) {
    if (!edge.label) continue;
    const layerA = layers.get(edge.from);
    const layerB = layers.get(edge.to);
    if (layerA === undefined || layerB === undefined || Math.abs(layerA - layerB) !== 1) continue;
    const g = Math.min(layerA, layerB);
    const { width: labelWidth, height: labelHeight } = measureEdgeLabel(edge.label);
    const need = (across ? labelWidth : labelHeight) + 2 * LABEL_MARGIN;
    gaps[g] = Math.max(gaps[g], need);
  }

  for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
    const row = rows[rowIndex];
    depthOffsets.push(depthCursor);
    const deepest = Math.max(
      ...row.map((id) => {
        const size = sizes.get(id) as { width: number; height: number };
        return across ? size.width : size.height;
      }),
      0,
    );
    depthEnds.push(depthCursor + deepest);
    depthCursor += deepest + gaps[rowIndex];
  }
  const totalDepth = Math.max(0, depthCursor - (gaps[rows.length - 1] ?? LAYER_GAP));

  const placed = new Map<string, LaidOutNode>();
  rows.forEach((row, rowIndex) => {
    let breadthCursor = (widestRow - rowBreadth[rowIndex]) / 2;
    for (const id of row) {
      const size = sizes.get(id) as { width: number; height: number };
      const node = byId.get(id) as FlowNode;
      const breadthSpan = across ? size.height : size.width;
      const depthStart = depthOffsets[rowIndex];

      placed.set(id, {
        ...node,
        layer: rowIndex,
        width: size.width,
        height: size.height,
        x: across ? depthStart : breadthCursor,
        y: across ? breadthCursor : depthStart,
      });
      breadthCursor += breadthSpan + NODE_GAP;
    }
  });

  const flip = chart.direction === "BT" || chart.direction === "RL";
  const nodes = [...placed.values()].map((node) =>
    flip
      ? across
        ? { ...node, x: totalDepth - node.x - node.width }
        : { ...node, y: totalDepth - node.y - node.height }
      : node,
  );
  const finals = new Map(nodes.map((node) => [node.id, node]));

  // An edge that skips a layer cannot be routed between its endpoints: the
  // straight path crosses whatever sits in the layers between them. Those edges
  // get a lane outside the node band instead, one per edge so they do not stack.
  const lanes = new Map<FlowEdge, Lane>();
  // Turn in the gap beyond the entire layer, including any larger siblings.
  const turn = (layer: number, towardNext: boolean) => {
    const depth = towardNext ? depthEnds[layer] + LANE_GAP / 2 : depthOffsets[layer] - LANE_GAP / 2;
    return flip ? totalDepth - depth : depth;
  };
  // Leave half a gap on both sides of the band. Wide labels need a wider lane.
  let laneCursor = widestRow + LANE_GAP / 2;
  for (const edge of edges) {
    const from = finals.get(edge.from);
    const to = finals.get(edge.to);
    if (!from || !to || Math.abs(to.layer - from.layer) <= 1) continue;

    const label = edge.label ? measureEdgeLabel(edge.label) : null;
    const breadth = label ? (across ? label.height : label.width) : 0;
    const laneSize = Math.max(LANE_GAP, breadth);
    const towardNext = to.layer > from.layer;
    lanes.set(edge, {
      position: laneCursor + laneSize / 2,
      exit: turn(from.layer, towardNext),
      entry: turn(to.layer, !towardNext),
    });
    laneCursor += laneSize;
  }
  const laneBand = lanes.size ? laneCursor - widestRow + LANE_GAP / 2 : 0;

  const routed = separateLabels(
    edges.map((edge) => route(edge, finals.get(edge.from), finals.get(edge.to), across, lanes.get(edge))),
    across,
  );

  const width = across ? totalDepth : widestRow + laneBand;
  const height = across ? widestRow + laneBand : totalDepth;

  let minX = 0;
  let minY = 0;
  let maxX = width;
  let maxY = height;
  for (const edge of routed) {
    if (!edge.labelAt) continue;
    const halfW = edge.labelAt.width / 2;
    const halfH = edge.labelAt.height / 2;
    minX = Math.min(minX, edge.labelAt.x - halfW);
    minY = Math.min(minY, edge.labelAt.y - halfH);
    maxX = Math.max(maxX, edge.labelAt.x + halfW);
    maxY = Math.max(maxY, edge.labelAt.y + halfH);
  }

  const dx = minX < 0 ? -minX : 0;
  const dy = minY < 0 ? -minY : 0;
  const shiftedNodes =
    dx > 0 || dy > 0 ? nodes.map((node) => ({ ...node, x: node.x + dx, y: node.y + dy })) : nodes;
  const shiftedEdges =
    dx > 0 || dy > 0
      ? routed.map((edge) => ({
          ...edge,
          segments: edge.segments.map((seg) => ({ ...seg, x: seg.x + dx, y: seg.y + dy })),
          arrowAt: edge.arrowAt ? { ...edge.arrowAt, x: edge.arrowAt.x + dx, y: edge.arrowAt.y + dy } : null,
          labelAt: edge.labelAt ? { ...edge.labelAt, x: edge.labelAt.x + dx, y: edge.labelAt.y + dy } : null,
        }))
      : routed;

  return {
    direction: chart.direction,
    nodes: shiftedNodes,
    edges: shiftedEdges,
    width: maxX - minX,
    height: maxY - minY,
  };
}

const placeLabel = (edge: FlowEdge, x: number, y: number): LaidOutEdge["labelAt"] => {
  if (!edge.label) return null;
  const { width, height } = measureEdgeLabel(edge.label);
  return { x, y, width, height };
};

const LABEL_GAP = 4;

/**
 * Every label starts at its edge's midpoint, so opposite edges (A->B, B->A) and
 * siblings crossing one gap land on top of each other. Slide each label along the
 * gap (x when flowing down, y when flowing across) until it clears the earlier ones.
 */
export function separateLabels(edges: LaidOutEdge[], across: boolean): LaidOutEdge[] {
  const placed: NonNullable<LaidOutEdge["labelAt"]>[] = [];
  return edges.map((edge) => {
    if (!edge.labelAt) return edge;
    const base = edge.labelAt;
    const home = across ? base.y : base.x;
    const at = (pos: number) => (across ? { ...base, y: pos } : { ...base, x: pos });
    const hits = (l: typeof base) =>
      placed.some(
        (o) =>
          Math.abs(o.x - l.x) < (o.width + l.width) / 2 + LABEL_GAP &&
          Math.abs(o.y - l.y) < (o.height + l.height) / 2 + LABEL_GAP,
      );
    let label = base;
    if (hits(base)) {
      // The nearest free spot is always flush against an earlier label.
      const size = across ? base.height : base.width;
      const candidates = placed
        .flatMap((o) => {
          const step = ((across ? o.height : o.width) + size) / 2 + LABEL_GAP;
          const pos = across ? o.y : o.x;
          return [pos - step, pos + step];
        })
        .sort((p, q) => Math.abs(p - home) - Math.abs(q - home));
      label = at(candidates.find((pos) => !hits(at(pos))) ?? home);
    }
    placed.push(label);
    return label === base ? edge : { ...edge, labelAt: label };
  });
}

interface Lane {
  position: number;
  exit: number;
  entry: number;
}

/** Three orthogonal segments between neighbours; five through a lane when not. */
function route(
  edge: FlowEdge,
  from: LaidOutNode | undefined,
  to: LaidOutNode | undefined,
  across: boolean,
  lane?: Lane,
): LaidOutEdge {
  if (!from || !to) return { ...edge, segments: [], arrowAt: null, labelAt: null };
  if (lane !== undefined) return routeThroughLane(edge, from, to, across, lane);

  if (across) {
    const forward = to.x >= from.x;
    const startX = forward ? from.x + from.width : from.x;
    const endX = forward ? to.x : to.x + to.width;
    const startY = from.y + from.height / 2;
    const endY = to.y + to.height / 2;
    const midX = (startX + endX) / 2;

    return {
      ...edge,
      segments: [
        span(Math.min(startX, midX), startY, Math.abs(midX - startX), LINE),
        span(midX - LINE / 2, Math.min(startY, endY), LINE, Math.abs(endY - startY)),
        span(Math.min(midX, endX), endY, Math.abs(endX - midX), LINE),
      ],
      arrowAt: edge.arrow ? { x: endX, y: endY, direction: forward ? "right" : "left" } : null,
      labelAt: placeLabel(edge, midX, (startY + endY) / 2),
    };
  }

  const forward = to.y >= from.y;
  const startY = forward ? from.y + from.height : from.y;
  const endY = forward ? to.y : to.y + to.height;
  const startX = from.x + from.width / 2;
  const endX = to.x + to.width / 2;
  const midY = (startY + endY) / 2;

  return {
    ...edge,
    segments: [
      span(startX - LINE / 2, Math.min(startY, midY), LINE, Math.abs(midY - startY)),
      span(Math.min(startX, endX), midY, Math.abs(endX - startX), LINE),
      span(endX - LINE / 2, Math.min(midY, endY), LINE, Math.abs(endY - midY)),
    ],
    arrowAt: edge.arrow ? { x: endX, y: endY, direction: forward ? "down" : "up" } : null,
    labelAt: placeLabel(edge, (startX + endX) / 2, midY),
  };
}

/**
 * Out of the source, down to a lane clear of every node, across, and back up
 * into the target. Longer than a direct route, and the only one that is honest
 * about not passing through the boxes in between.
 */
function routeThroughLane(
  edge: FlowEdge,
  from: LaidOutNode,
  to: LaidOutNode,
  across: boolean,
  { position: lane, exit, entry }: Lane,
): LaidOutEdge {
  if (across) {
    const forward = to.x >= from.x;
    const startX = forward ? from.x + from.width : from.x;
    const endX = forward ? to.x : to.x + to.width;
    const startY = from.y + from.height / 2;
    const endY = to.y + to.height / 2;
    const outX = exit;
    const inX = entry;

    return {
      ...edge,
      segments: [
        span(Math.min(startX, outX), startY, Math.abs(outX - startX), LINE),
        span(outX - LINE / 2, Math.min(startY, lane), LINE, Math.abs(lane - startY)),
        span(Math.min(outX, inX), lane, Math.abs(inX - outX), LINE),
        span(inX - LINE / 2, Math.min(endY, lane), LINE, Math.abs(lane - endY)),
        span(Math.min(inX, endX), endY, Math.abs(endX - inX), LINE),
      ],
      arrowAt: edge.arrow ? { x: endX, y: endY, direction: forward ? "right" : "left" } : null,
      labelAt: placeLabel(edge, (outX + inX) / 2, lane),
    };
  }

  const forward = to.y >= from.y;
  const startY = forward ? from.y + from.height : from.y;
  const endY = forward ? to.y : to.y + to.height;
  const startX = from.x + from.width / 2;
  const endX = to.x + to.width / 2;
  const outY = exit;
  const inY = entry;

  return {
    ...edge,
    segments: [
      span(startX - LINE / 2, Math.min(startY, outY), LINE, Math.abs(outY - startY)),
      span(Math.min(startX, lane), outY, Math.abs(lane - startX), LINE),
      span(lane - LINE / 2, Math.min(outY, inY), LINE, Math.abs(inY - outY)),
      span(Math.min(lane, endX), inY, Math.abs(endX - lane), LINE),
      span(endX - LINE / 2, Math.min(inY, endY), LINE, Math.abs(endY - inY)),
    ],
    arrowAt: edge.arrow ? { x: endX, y: endY, direction: forward ? "down" : "up" } : null,
    labelAt: placeLabel(edge, lane, (outY + inY) / 2),
  };
}

const span = (x: number, y: number, width: number, height: number): Segment => ({
  x,
  y,
  width: Math.max(width, LINE),
  height: Math.max(height, LINE),
});

/* -------------------------------------------------------------------------- */
/* Sequence diagrams                                                            */
/* -------------------------------------------------------------------------- */

export interface SequenceColumn {
  id: string;
  label: string;
  actor: boolean;
  centerX: number;
  width: number;
}

export interface SequenceLayout {
  rows: SequenceRow[];
  columns: SequenceColumn[];
  gap: number;
  width: number;
  height: number;
}

type SequenceRow = { text: string; left: number; width: number } & (
  | { kind: "note" }
  | {
      kind: "message";
      self: boolean;
      lineLeft: number;
      lineWidth: number;
      style: MessageStyle;
      arrow: ArrowHead;
      pointsRight: boolean;
      markerLeft: number;
    }
);

export const SEQUENCE_MARKER_SIZE = 10;
const SEQ_ROW = 44;
const SEQ_HEADER = 40;
const SEQ_GAP = 40;
const SEQ_MIN_COLUMN = 96;

/**
 * Columns are sized to their own label, not to a shared width: one participant
 * called "Payment gateway" should not push every other column that wide.
 */
export function layoutSequence({ participants, events }: SequenceDiagram): SequenceLayout {
  const columns: SequenceColumn[] = [];
  let cursor = 0;

  for (const participant of participants) {
    const width = Math.max(SEQ_MIN_COLUMN, Math.ceil(textWidth(participant.label, NODE_FONT)) + PADDING_X * 2);
    columns.push({ ...participant, width, centerX: cursor + width / 2 });
    cursor += width + SEQ_GAP;
  }

  const width = Math.max(0, cursor - SEQ_GAP);
  const centers = new Map(columns.map((col) => [col.id, col.centerX]));
  const labelWidth = Math.min(width, 160);
  const labelLeft = (center: number) => Math.max(0, Math.min(width - labelWidth, center - labelWidth / 2));
  const rows = events.map((event): SequenceRow => {
    if (event.kind === "note") {
      const center = centers.get(event.over[0]) ?? width / 2;
      return { kind: "note", text: event.text, left: labelLeft(center), width: labelWidth };
    }
    const from = centers.get(event.from)!;
    const to = centers.get(event.to)!;
    const self = event.from === event.to;
    const left = self ? labelLeft(from) : Math.min(from, to);
    const span = Math.abs(to - from);
    const pointsRight = to > from;
    let markerLeft = pointsRight ? span - SEQUENCE_MARKER_SIZE : 0;
    if (event.arrow === "cross") {
      markerLeft = (pointsRight ? span : 0) - SEQUENCE_MARKER_SIZE / 2;
    }
    return {
      kind: "message",
      text: event.text,
      left,
      width: self ? labelWidth : span,
      self,
      lineLeft: self ? from - left : 0,
      lineWidth: self ? 24 : span,
      style: event.style,
      arrow: event.arrow,
      pointsRight,
      markerLeft,
    };
  });

  return {
    columns,
    rows,
    gap: SEQ_GAP,
    width,
    height: SEQ_HEADER + events.length * SEQ_ROW + 12,
  };
}

/* -------------------------------------------------------------------------- */
/* Fitting a drawing to the space it gets                                       */
/* -------------------------------------------------------------------------- */

/** Below this the labels stop being readable; scroll instead of shrinking further. */
export const MIN_SCALE = 0.55;
/** Above this a three-node diagram would look like a poster. */
export const MAX_SCALE = 1.3;

/**
 * How much to scale a drawing for the width it was actually given.
 *
 * A diagram has no business being rendered at whatever size its node labels
 * happened to add up to. Wide ones shrink to fit, small ones grow a little so
 * they do not sit lost in a wide row, and the shrinking stops where the text
 * stops being readable — past that the caller scrolls instead.
 */
export function fitScale(available: number, natural: number): number {
  if (!(available > 0) || !(natural > 0)) return 1;
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, available / natural));
}

/**
 * True when the drawing still does not fit after shrinking as far as it may,
 * or when the reader has zoomed a fitted drawing past the row.
 */
export function overflowsAfterFit(available: number, natural: number, zoom = 1): boolean {
  if (!(available > 0) || !(natural > 0)) return false;
  return natural * fitScale(available, natural) * zoom > available + 0.5;
}
