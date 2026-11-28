import type { JAgentDeskAgentBackgroundWorkActivityProcess } from "@jagentdesk/client";

/**
 * The activity canvas's geometry (spec 04 §27c "Activity"): a top-down tree of cards, each
 * parent centred over its children, orthogonal connectors with rounded corners between them.
 * Pure, so the canvas only draws what this returns.
 */

export type ActivityProcess = JAgentDeskAgentBackgroundWorkActivityProcess;
export type ProcessStatus = "running" | "done" | "failed" | "waiting";

export const CARD_WIDTH = 260;
export const ROOT_CARD_WIDTH = 320;
/** Padding 12 · row 28 · gap 8 · two command lines 36 · gap 8 · usage 16 · padding 12. */
export const CARD_HEIGHT = 120;
/** The root's progress bar and its gap. */
export const ROOT_PROGRESS_HEIGHT = 14;
export const GAP_X = 24;
export const GAP_Y = 48;
/** More children than this collapse into a "+N more" card. */
export const MAX_VISIBLE_CHILDREN = 6;
export const MORE_CARD_WIDTH = 120;
export const MORE_CARD_HEIGHT = 36;
export const CONNECTOR_RADIUS = 8;
/** Room around the tree inside the canvas. */
export const CANVAS_PADDING = 24;

export interface CardBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ProcessCardLayout extends CardBox {
  kind: "process";
  key: string;
  process: ActivityProcess;
  status: ProcessStatus;
  isRoot: boolean;
}

export interface MoreCardLayout extends CardBox {
  kind: "more";
  key: string;
  parentPid: number;
  hidden: number;
}

export type CardLayout = ProcessCardLayout | MoreCardLayout;

export interface ConnectorLayout {
  key: string;
  /** The child's status colours the line. */
  status: ProcessStatus;
  path: string;
  from: { x: number; y: number };
  to: { x: number; y: number };
}

export interface ActivityLayout {
  cards: CardLayout[];
  connectors: ConnectorLayout[];
  width: number;
  height: number;
}

export function processStatus(process: ActivityProcess): ProcessStatus {
  if (process.state === "running") return process.waiting ? "waiting" : "running";
  if (process.exitCode !== null && process.exitCode !== 0) return "failed";
  return "done";
}

/** Draw order: quiet lines first, so a running line stays on top where trunks overlap. */
const STATUS_ORDER: Record<ProcessStatus, number> = { done: 0, waiting: 1, failed: 2, running: 3 };

interface TreeNode {
  process: ActivityProcess;
  children: TreeNode[];
}

/**
 * `expanded` lists the parents whose "+N more" was opened. `rootProgress` adds the progress
 * bar's height to the root card.
 */
export function layoutActivityTree(
  processes: readonly ActivityProcess[],
  options: { expanded?: ReadonlySet<number>; rootProgress?: boolean } = {},
): ActivityLayout {
  const root = buildTree(processes);
  if (!root) return { cards: [], connectors: [], width: 0, height: 0 };
  const expanded = options.expanded ?? new Set<number>();
  const rootHeight = CARD_HEIGHT + (options.rootProgress ? ROOT_PROGRESS_HEIGHT : 0);

  type Item = { node: TreeNode } | { more: { parentPid: number; hidden: number } };
  // One list per node: the measured spans are keyed by these very items.
  const childItems = new Map<TreeNode, Item[]>();
  const visibleChildren = (node: TreeNode): Item[] => {
    const known = childItems.get(node);
    if (known) return known;
    const all = node.children;
    let items: Item[];
    if (all.length <= MAX_VISIBLE_CHILDREN || expanded.has(node.process.pid)) {
      items = all.map((child) => ({ node: child }));
    } else {
      // The oldest exited children fold first, so what runs now stays in view; the fold sits
      // first, where those children were.
      const keep = new Set(foldOrder(all).slice(0, MAX_VISIBLE_CHILDREN));
      items = [
        { more: { parentPid: node.process.pid, hidden: all.length - MAX_VISIBLE_CHILDREN } },
        ...all.filter((child) => keep.has(child)).map((child) => ({ node: child })),
      ];
    }
    childItems.set(node, items);
    return items;
  };
  const widthOf = (item: Item, isRoot: boolean) => {
    if ("more" in item) return MORE_CARD_WIDTH;
    return isRoot ? ROOT_CARD_WIDTH : CARD_WIDTH;
  };
  const heightOf = (item: Item, isRoot: boolean) => {
    if ("more" in item) return MORE_CARD_HEIGHT;
    return isRoot ? rootHeight : CARD_HEIGHT;
  };

  // Subtree widths, bottom up.
  const spans = new Map<Item, number>();
  const measure = (item: Item, isRoot: boolean): number => {
    const own = widthOf(item, isRoot);
    if ("more" in item) {
      spans.set(item, own);
      return own;
    }
    const children = visibleChildren(item.node);
    const childrenSpan =
      children.reduce((sum, child) => sum + measure(child, false), 0) +
      GAP_X * Math.max(0, children.length - 1);
    const span = Math.max(own, childrenSpan);
    spans.set(item, span);
    return span;
  };
  const rootItem: Item = { node: root };
  const totalWidth = measure(rootItem, true);

  const levelY = (depth: number) =>
    depth === 0 ? 0 : rootHeight + GAP_Y + (depth - 1) * (CARD_HEIGHT + GAP_Y);

  const cards: CardLayout[] = [];
  const connectors: ConnectorLayout[] = [];
  let maxBottom = 0;
  const place = (item: Item, left: number, depth: number, parent: CardBox | null): void => {
    const span = spans.get(item) ?? 0;
    const isRoot = depth === 0;
    const width = widthOf(item, isRoot);
    const height = heightOf(item, isRoot);
    const box = { x: left + (span - width) / 2, y: levelY(depth), width, height };
    maxBottom = Math.max(maxBottom, box.y + box.height);
    if ("more" in item) {
      cards.push({ kind: "more", key: `more-${item.more.parentPid}`, ...item.more, ...box });
      if (parent) connectors.push(connector(`more-${item.more.parentPid}`, "done", parent, box));
      return;
    }
    const { process } = item.node;
    const status = processStatus(process);
    cards.push({ kind: "process", key: `p-${process.pid}`, process, status, isRoot, ...box });
    if (parent) connectors.push(connector(`p-${process.pid}`, status, parent, box));
    const children = visibleChildren(item.node);
    const childrenSpan =
      children.reduce((sum, child) => sum + (spans.get(child) ?? 0), 0) +
      GAP_X * Math.max(0, children.length - 1);
    let cursor = left + (span - childrenSpan) / 2;
    for (const child of children) {
      place(child, cursor, depth + 1, box);
      cursor += (spans.get(child) ?? 0) + GAP_X;
    }
  };
  place(rootItem, 0, 0, null);
  connectors.sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status]);

  // Shift everything inside the canvas padding.
  for (const card of cards) {
    card.x += CANVAS_PADDING;
    card.y += CANVAS_PADDING;
  }
  for (const line of connectors) {
    line.from = { x: line.from.x + CANVAS_PADDING, y: line.from.y + CANVAS_PADDING };
    line.to = { x: line.to.x + CANVAS_PADDING, y: line.to.y + CANVAS_PADDING };
    line.path = orthogonalPath(line.from, line.to);
  }
  return {
    cards,
    connectors,
    width: totalWidth + CANVAS_PADDING * 2,
    height: maxBottom + CANVAS_PADDING * 2,
  };
}

/** Children in the order they stay visible: running ones, then the most recently ended. */
function foldOrder(children: readonly TreeNode[]): TreeNode[] {
  const running = children.filter((child) => child.process.state === "running");
  const ended = children
    .filter((child) => child.process.state !== "running")
    .toSorted((a, b) => (b.process.endedAt ?? "").localeCompare(a.process.endedAt ?? ""));
  return [...running, ...ended];
}

function connector(
  key: string,
  status: ProcessStatus,
  parent: CardBox,
  child: CardBox,
): ConnectorLayout {
  const from = { x: parent.x + parent.width / 2, y: parent.y + parent.height };
  const to = { x: child.x + child.width / 2, y: child.y };
  return { key, status, path: "", from, to };
}

/**
 * Down from the parent's port, across at mid-gap, down into the child's port, with the two
 * corners rounded by up to {@link CONNECTOR_RADIUS}.
 */
export function orthogonalPath(from: { x: number; y: number }, to: { x: number; y: number }) {
  const dx = to.x - from.x;
  if (Math.abs(dx) < 0.5) return `M ${round(from.x)} ${round(from.y)} V ${round(to.y)}`;
  const midY = (from.y + to.y) / 2;
  const radius = Math.min(CONNECTOR_RADIUS, Math.abs(dx) / 2, (to.y - from.y) / 4);
  const sign = dx > 0 ? 1 : -1;
  return [
    `M ${round(from.x)} ${round(from.y)}`,
    `V ${round(midY - radius)}`,
    `Q ${round(from.x)} ${round(midY)} ${round(from.x + sign * radius)} ${round(midY)}`,
    `H ${round(to.x - sign * radius)}`,
    `Q ${round(to.x)} ${round(midY)} ${round(to.x)} ${round(midY + radius)}`,
    `V ${round(to.y)}`,
  ].join(" ");
}

function round(value: number): number {
  return Math.round(value * 10) / 10;
}

/** The root and its children; a process whose parent was pruned hangs from the root. */
function buildTree(processes: readonly ActivityProcess[]): TreeNode | null {
  const rootProcess = processes.find((process) => process.parentPid === null);
  if (!rootProcess) return null;
  const nodes = new Map<number, TreeNode>();
  for (const process of processes) nodes.set(process.pid, { process, children: [] });
  const root = nodes.get(rootProcess.pid) as TreeNode;
  for (const process of processes) {
    if (process.pid === rootProcess.pid) continue;
    const node = nodes.get(process.pid) as TreeNode;
    const parent =
      process.parentPid !== null && process.parentPid !== process.pid
        ? nodes.get(process.parentPid)
        : undefined;
    (parent && !isAncestor(node, parent) ? parent : root).children.push(node);
  }
  return root;
}

/** Guards against a cycle from a reused pid. */
function isAncestor(node: TreeNode, candidate: TreeNode): boolean {
  const stack = [...node.children];
  while (stack.length > 0) {
    const next = stack.pop() as TreeNode;
    if (next === candidate) return true;
    stack.push(...next.children);
  }
  return false;
}

/** Scale that fits the tree in the viewport, kept inside the zoom range. */
export const MIN_ZOOM = 0.5;
export const MAX_ZOOM = 2;

export function clampZoom(scale: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, scale));
}

export interface Viewport {
  scale: number;
  x: number;
  y: number;
}

export function fitViewport(
  content: { width: number; height: number },
  viewport: { width: number; height: number },
): Viewport {
  if (content.width <= 0 || viewport.width <= 0 || viewport.height <= 0) {
    return { scale: 1, x: 0, y: 0 };
  }
  const scale = clampZoom(
    Math.min(1, viewport.width / content.width, viewport.height / content.height),
  );
  return {
    scale,
    x: (viewport.width - content.width * scale) / 2,
    // A tree taller than the view starts at its root.
    y: Math.max(0, (viewport.height - content.height * scale) / 2),
  };
}

/** Zoom by `factor` keeping the point under `focus` (viewport coordinates) still. */
export function zoomAround(view: Viewport, factor: number, focus: { x: number; y: number }) {
  const scale = clampZoom(view.scale * factor);
  const ratio = scale / view.scale;
  return {
    scale,
    x: focus.x - (focus.x - view.x) * ratio,
    y: focus.y - (focus.y - view.y) * ratio,
  };
}

/** True when two cards overlap; the layout must never produce one (A4.27c.10). */
export function cardsOverlap(a: CardBox, b: CardBox): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}
