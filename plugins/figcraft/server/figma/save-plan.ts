import { createHash } from "node:crypto";
import type { FigcraftFigmaNotSaved } from "@jagentdesk/protocol/figcraft/rpc-schemas";
import type { FigcraftDocumentJson, FigcraftDocumentNode } from "../cli.js";

// Save to Figma's plan (spec 48.3b): what changed in the FigCraft working copy since the version
// that was opened, by Figma node id, turned into Plugin API scripts for Figma's `use_figma`.
//
// FigCraft renumbers nodes on import, so `openFigmaFile` records which FigCraft id came from
// which Figma id (`mapFigmaIds`, a parallel walk of both trees). The diff compares the baseline
// FigCraft JSON with the current one: updates first (in tree order), then created layers
// (parents before children), then deletions (topmost only). A property FigCraft has and Figma
// does not, or a layer kind the Plugin API cannot create, goes to the "Not saved to Figma" list
// instead of being dropped silently.

export interface SaveOp {
  kind: "update" | "create" | "delete";
  fcId: number;
  name: string;
  /** Plugin API statements for this op (run inside the batch's async body). */
  code: string;
}

export interface SavePlan {
  ops: SaveOp[];
  notSaved: FigcraftFigmaNotSaved[];
}

/** `format` of a compact baseline (spec 48.2c): a Figma file's full FigCraft JSON was 106 MB. */
export const COMPACT_BASELINE_FORMAT = "figcraft-baseline-compact-1";

/** Properties Save to Figma (official and Live sync) turns into changes, kept as they are. */
const COMPARED_KEYS = new Set([
  "id",
  "type",
  "name",
  "parent",
  "children",
  "visible",
  "opacity",
  "transform",
  "width",
  "height",
  "characters",
  "style",
  "fills",
  "strokes",
  "stroke_weight",
  "corner_radius",
  "clip",
  "layout",
  "child_layout",
  "effects",
]);

/**
 * The document reduced to what the diff needs: the compared properties as they are, every other
 * property as a short hash, so a change to it is still reported in "Not saved to Figma" without
 * keeping its value (vector paths, images, prototype data). Both sides of a diff go through this.
 */
export function compactDocument(doc: FigcraftDocumentJson): FigcraftDocumentJson {
  if (doc.format === COMPACT_BASELINE_FORMAT) return doc;
  const nodes: Record<string, FigcraftDocumentNode> = {};
  for (const [id, node] of Object.entries(doc.nodes)) {
    const compact: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(node))
      compact[key] = COMPARED_KEYS.has(key)
        ? value
        : `#${createHash("sha1")
            .update(JSON.stringify(value) ?? "")
            .digest("base64url")
            .slice(0, 16)}`;
    nodes[id] = compact as FigcraftDocumentNode;
  }
  return { format: COMPACT_BASELINE_FORMAT, name: doc.name, pages: doc.pages, nodes };
}

/** FigCraft id → Figma id, from a parallel walk of the REST tree and its FigCraft import. */
export function mapFigmaIds(
  rest: FigmaRestFile,
  doc: FigcraftDocumentJson,
): Record<string, string> {
  const map: Record<string, string> = {};
  const canvases = rest.document?.children ?? [];
  const pages = doc.pages.map((id) => doc.nodes[String(id)]).filter(Boolean);
  pairChildren(pages, canvases, doc, map);
  return map;
}

export interface FigmaRestNode {
  id: string;
  name?: string;
  type?: string;
  children?: FigmaRestNode[];
  [key: string]: unknown;
}

export interface FigmaRestFile {
  name?: string;
  version?: string;
  lastModified?: string;
  document?: FigmaRestNode;
}

function pairChildren(
  fcNodes: FigcraftDocumentNode[],
  figmaNodes: FigmaRestNode[],
  doc: FigcraftDocumentJson,
  map: Record<string, string>,
): void {
  // Greedy in order: the import keeps order and drops what it cannot read, so each FigCraft node
  // pairs with the next Figma sibling of the same name.
  let cursor = 0;
  for (const fc of fcNodes) {
    let index = cursor;
    while (index < figmaNodes.length && (figmaNodes[index].name ?? "") !== (fc.name ?? "")) index++;
    if (index >= figmaNodes.length) continue;
    const figma = figmaNodes[index];
    cursor = index + 1;
    map[String(fc.id)] = figma.id;
    const children = (fc.children ?? []).map((id) => doc.nodes[String(id)]).filter(Boolean);
    pairChildren(children, figma.children ?? [], doc, map);
  }
}

// ── values ──

const js = (value: unknown) => JSON.stringify(value);

interface FcColor {
  r: number;
  g: number;
  b: number;
  a?: number;
}

interface FcPaint {
  type?: string;
  color?: FcColor;
  opacity?: number;
  visible?: boolean;
}

/** Solid paints convert; anything else is reported. */
function paints(value: unknown): { ok: true; code: string } | { ok: false; reason: string } {
  const list = Array.isArray(value) ? (value as FcPaint[]) : [];
  const out: unknown[] = [];
  for (const paint of list) {
    if (paint.type !== "solid" || !paint.color)
      return { ok: false, reason: `${paint.type ?? "unknown"} paints are not saved to Figma yet` };
    out.push({
      type: "SOLID",
      color: { r: paint.color.r, g: paint.color.g, b: paint.color.b },
      opacity: (paint.color.a ?? 1) * (paint.opacity ?? 1),
      visible: paint.visible !== false,
    });
  }
  return { ok: true, code: js(out) };
}

const ALIGN: Record<string, string> = {
  min: "MIN",
  center: "CENTER",
  max: "MAX",
  spaceBetween: "SPACE_BETWEEN",
  space_between: "SPACE_BETWEEN",
  baseline: "BASELINE",
};
const SIZING: Record<string, string> = { fixed: "FIXED", hug: "HUG", fill: "FILL" };

interface FcLayout {
  mode?: string;
  gap?: number;
  cross_gap?: number;
  padding?: number[];
  main_align?: string;
  cross_align?: string;
  wrap?: boolean;
}

interface FcEffect {
  type?: string;
  color?: FcColor;
  offset?: number[] | { x: number; y: number };
  radius?: number;
  spread?: number;
  visible?: boolean;
}

// oxlint-disable-next-line complexity -- one branch per property or effect kind
function effects(value: unknown): { ok: true; code: string } | { ok: false; reason: string } {
  const list = Array.isArray(value) ? (value as FcEffect[]) : [];
  const out: unknown[] = [];
  for (const effect of list) {
    const kind = (effect.type ?? "").toLowerCase().replace(/[^a-z]/g, "");
    const visible = effect.visible !== false;
    if (kind === "dropshadow" || kind === "innershadow") {
      const offset = Array.isArray(effect.offset)
        ? { x: effect.offset[0] ?? 0, y: effect.offset[1] ?? 0 }
        : (effect.offset ?? { x: 0, y: 0 });
      const color = effect.color ?? { r: 0, g: 0, b: 0, a: 0.25 };
      out.push({
        type: kind === "dropshadow" ? "DROP_SHADOW" : "INNER_SHADOW",
        color: { r: color.r, g: color.g, b: color.b, a: color.a ?? 1 },
        offset,
        radius: effect.radius ?? 0,
        spread: effect.spread ?? 0,
        visible,
        blendMode: "NORMAL",
      });
    } else if (kind === "layerblur" || kind === "backgroundblur" || kind === "blur") {
      out.push({
        type: kind === "backgroundblur" ? "BACKGROUND_BLUR" : "LAYER_BLUR",
        radius: effect.radius ?? 0,
        visible,
      });
    } else
      return {
        ok: false,
        reason: `${effect.type ?? "unknown"} effects are not saved to Figma yet`,
      };
  }
  return { ok: true, code: js(out) };
}

/**
 * Statements that set one changed FigCraft property on `n`, or the reason it cannot be saved.
 * `node` is the whole current FigCraft node (some setters need sibling fields).
 */
// oxlint-disable-next-line complexity -- one branch per property or effect kind
function setter(
  key: string,
  node: FigcraftDocumentNode,
): { code: string } | { reason: string } | null {
  const value = node[key];
  switch (key) {
    case "name":
      return { code: `n.name = ${js(value ?? "")};` };
    case "visible":
      return { code: `n.visible = ${value !== false};` };
    case "opacity":
      return { code: `n.opacity = ${js(typeof value === "number" ? value : 1)};` };
    case "transform": {
      const t = Array.isArray(value) ? (value as number[]) : [1, 0, 0, 1, 0, 0];
      const rotation = (-Math.atan2(t[1] ?? 0, t[0] ?? 1) * 180) / Math.PI;
      return {
        code: `n.x = ${js(t[4] ?? 0)}; n.y = ${js(t[5] ?? 0)};${Math.abs(rotation) > 1e-6 ? ` n.rotation = ${js(Number(rotation.toFixed(4)))};` : ""}`,
      };
    }
    case "width":
    case "height":
      return {
        code: `if ("resize" in n) n.resize(${js(Math.max(Number(node.width ?? 0), 0.01))}, ${js(Math.max(Number(node.height ?? 0), 0.01))});`,
      };
    case "characters":
      return {
        code: `if (n.type === "TEXT") { await loadFonts(n); n.characters = ${js(value ?? "")}; }`,
      };
    case "style": {
      const style = (value ?? {}) as {
        font_family?: string;
        font_style?: string;
        font_size?: number;
      };
      const font = { family: style.font_family ?? "Inter", style: style.font_style ?? "Regular" };
      return {
        code: `if (n.type === "TEXT") { await loadFonts(n); await figma.loadFontAsync(${js(font)}); n.fontName = ${js(font)}; n.fontSize = ${js(style.font_size ?? 12)}; }`,
      };
    }
    case "fills":
    case "strokes": {
      const converted = paints(value);
      if (!converted.ok) return { reason: converted.reason };
      return { code: `n.${key} = ${converted.code};` };
    }
    case "stroke_weight":
      return { code: `n.strokeWeight = ${js(value ?? 1)};` };
    case "corner_radius": {
      if (Array.isArray(value)) {
        const [tl, tr, br, bl] = value as number[];
        return {
          code: `n.topLeftRadius = ${js(tl ?? 0)}; n.topRightRadius = ${js(tr ?? 0)}; n.bottomRightRadius = ${js(br ?? 0)}; n.bottomLeftRadius = ${js(bl ?? 0)};`,
        };
      }
      return { code: `n.cornerRadius = ${js(value ?? 0)};` };
    }
    case "clip":
      return { code: `if ("clipsContent" in n) n.clipsContent = ${value !== false};` };
    case "layout": {
      const layout = (value ?? null) as FcLayout | null;
      if (!layout || !layout.mode || layout.mode === "none")
        return { code: `if ("layoutMode" in n) n.layoutMode = "NONE";` };
      if (layout.mode === "grid") return { reason: "Grid layout is not saved to Figma yet" };
      const [top, right, bottom, left] = layout.padding ?? [0, 0, 0, 0];
      return {
        code: [
          `n.layoutMode = ${js(layout.mode === "horizontal" ? "HORIZONTAL" : "VERTICAL")};`,
          `n.itemSpacing = ${js(layout.gap ?? 0)};`,
          `n.paddingTop = ${js(top ?? 0)}; n.paddingRight = ${js(right ?? 0)}; n.paddingBottom = ${js(bottom ?? 0)}; n.paddingLeft = ${js(left ?? 0)};`,
          `n.primaryAxisAlignItems = ${js(ALIGN[layout.main_align ?? "min"] ?? "MIN")};`,
          `n.counterAxisAlignItems = ${js(ALIGN[layout.cross_align ?? "min"] === "SPACE_BETWEEN" ? "MIN" : (ALIGN[layout.cross_align ?? "min"] ?? "MIN"))};`,
          `n.layoutWrap = ${js(layout.wrap ? "WRAP" : "NO_WRAP")};`,
        ].join(" "),
      };
    }
    case "child_layout": {
      const child = (value ?? {}) as { sizing_h?: string; sizing_v?: string; absolute?: boolean };
      return {
        code: `if ("layoutSizingHorizontal" in n) { try { n.layoutSizingHorizontal = ${js(SIZING[child.sizing_h ?? "fixed"] ?? "FIXED")}; n.layoutSizingVertical = ${js(SIZING[child.sizing_v ?? "fixed"] ?? "FIXED")}; } catch (_) {} } if ("layoutPositioning" in n && n.parent && n.parent.layoutMode && n.parent.layoutMode !== "NONE") n.layoutPositioning = ${js(child.absolute ? "ABSOLUTE" : "AUTO")};`,
      };
    }
    case "effects": {
      const converted = effects(value);
      if (!converted.ok) return { reason: converted.reason };
      return { code: `n.effects = ${converted.code};` };
    }
    // Structure is handled by create/delete; ids and bookkeeping never travel.
    case "id":
    case "parent":
    case "children":
    case "type":
      return null;
    default:
      return { reason: `FigCraft property ${key} has no Figma equivalent here` };
  }
}

const CREATE: Record<string, string> = {
  frame: "figma.createFrame()",
  rectangle: "figma.createRectangle()",
  ellipse: "figma.createEllipse()",
  text: "figma.createText()",
  component: "figma.createComponent()",
  line: "figma.createLine()",
  polygon: "figma.createPolygon()",
  star: "figma.createStar()",
};

/** Keys set on a new layer, in this order (size before position; text font before characters). */
const CREATE_KEYS = [
  "name",
  "style",
  "characters",
  "width",
  "transform",
  "fills",
  "strokes",
  "stroke_weight",
  "corner_radius",
  "opacity",
  "visible",
  "clip",
  "layout",
  "child_layout",
  "effects",
];

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Every node id in tree order (pages, then depth-first). */
export function treeOrder(doc: FigcraftDocumentJson): number[] {
  const order: number[] = [];
  const visit = (id: number) => {
    const node = doc.nodes[String(id)];
    if (!node) return;
    order.push(id);
    for (const child of node.children ?? []) visit(child);
  };
  for (const page of doc.pages) visit(page);
  return order;
}

// oxlint-disable-next-line complexity -- one branch per property or effect kind
export function planSave(input: {
  baseline: FigcraftDocumentJson;
  current: FigcraftDocumentJson;
  idMap: Record<string, string>;
}): SavePlan {
  const { baseline, current, idMap } = input;
  const ops: SaveOp[] = [];
  const notSaved: FigcraftFigmaNotSaved[] = [];
  const order = treeOrder(current);
  const ref = (fcId: number) => idMap[String(fcId)];

  // Updates.
  for (const id of order) {
    const before = baseline.nodes[String(id)];
    const after = current.nodes[String(id)];
    if (!before || !after || after.type === "page") continue;
    const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(
      (key) => !same(before[key], after[key]),
    );
    if (changed.length === 0) continue;
    const figmaId = ref(id);
    if (!figmaId) {
      notSaved.push({
        nodeId: null,
        nodeName: after.name ?? `#${id}`,
        reason: "This layer has no Figma counterpart",
      });
      continue;
    }
    if (before.parent !== after.parent)
      notSaved.push({
        nodeId: figmaId,
        nodeName: after.name ?? figmaId,
        reason: "Moving a layer to another parent is not saved to Figma yet",
      });
    const statements: string[] = [];
    const sized = new Set<string>();
    for (const key of changed) {
      if ((key === "width" || key === "height") && sized.has("size")) continue;
      const result = setter(key, after);
      if (!result) continue;
      if ("reason" in result) {
        notSaved.push({ nodeId: figmaId, nodeName: after.name ?? figmaId, reason: result.reason });
        continue;
      }
      if (key === "width" || key === "height") sized.add("size");
      statements.push(result.code);
    }
    if (statements.length === 0) continue;
    ops.push({
      kind: "update",
      fcId: id,
      name: after.name ?? figmaId,
      code: `{ const n = await node(${js(figmaId)}); ${statements.join(" ")} }`,
    });
  }

  // Created layers: parents first (tree order), parent from Figma or from this save.
  const created = new Set<number>();
  for (const id of order) {
    if (baseline.nodes[String(id)]) continue;
    const node = current.nodes[String(id)];
    if (!node || node.type === "page") continue;
    const factory = CREATE[node.type];
    const parentId = node.parent;
    const parentFigma = parentId !== undefined ? ref(parentId) : undefined;
    const parentCreated = parentId !== undefined && created.has(parentId);
    if (!factory) {
      notSaved.push({
        nodeId: null,
        nodeName: node.name ?? `#${id}`,
        reason: `Creating ${node.type} layers in Figma is not supported yet`,
      });
      continue;
    }
    if (!parentFigma && !parentCreated) {
      notSaved.push({
        nodeId: null,
        nodeName: node.name ?? `#${id}`,
        reason: "Its parent is not in Figma",
      });
      continue;
    }
    created.add(id);
    const statements = [
      node.type === "text"
        ? `await figma.loadFontAsync({ family: "Inter", style: "Regular" });`
        : "",
      `const n = ${factory};`,
      `const p = ${parentCreated ? `made[${js(String(parentId))}] ?? await node(created[${js(String(parentId))}])` : `await node(${js(parentFigma)})`};`,
      `p.appendChild(n);`,
    ];
    for (const key of CREATE_KEYS) {
      if (node[key] === undefined) continue;
      const result = setter(key, node);
      if (!result) continue;
      if ("reason" in result) {
        notSaved.push({ nodeId: null, nodeName: node.name ?? `#${id}`, reason: result.reason });
        continue;
      }
      statements.push(result.code);
    }
    statements.push(`made[${js(String(id))}] = n; created[${js(String(id))}] = n.id;`);
    ops.push({
      kind: "create",
      fcId: id,
      name: node.name ?? `#${id}`,
      code: `{ ${statements.filter(Boolean).join(" ")} }`,
    });
  }

  // Deleted layers: only the topmost of a removed subtree.
  for (const id of treeOrder(baseline)) {
    if (current.nodes[String(id)]) continue;
    const node = baseline.nodes[String(id)];
    if (!node || node.type === "page") continue;
    if (node.parent !== undefined && !current.nodes[String(node.parent)]) continue;
    const figmaId = ref(id);
    if (!figmaId) continue;
    ops.push({
      kind: "delete",
      fcId: id,
      name: node.name ?? figmaId,
      code: `{ const n = await node(${js(figmaId)}); n.remove(); }`,
    });
  }
  return { ops, notSaved };
}

/**
 * One batch's Plugin API script. `createdBefore` maps FigCraft ids to Figma ids of layers earlier
 * batches made, so a child made later finds its parent; the script returns the ids it made as JSON
 * (`{"created": {...}}`).
 */
export function scriptFor(batch: SaveOp[], createdBefore: Record<string, string>): string {
  return [
    `const created = ${js(createdBefore)};`,
    `const made = {};`,
    `async function node(id) { const n = await figma.getNodeByIdAsync(id); if (!n) throw new Error("Figma node " + id + " not found"); return n; }`,
    `async function loadFonts(n) { if (n.type !== "TEXT") return; const fonts = n.fontName === figma.mixed ? n.getRangeAllFontNames(0, n.characters.length) : [n.fontName]; for (const f of fonts) await figma.loadFontAsync(f); }`,
    ...batch.map((op) => `// ${op.kind} ${op.name.replace(/\n/g, " ")}\n${op.code}`),
    `const out = {}; for (const k of Object.keys(made)) out[k] = made[k].id;`,
    `return JSON.stringify({ created: out });`,
  ].join("\n");
}

/** The ids a batch made, from `use_figma`'s text result. */
export function createdFromResult(
  content: { type: string; text?: string }[],
): Record<string, string> {
  for (const block of content) {
    if (block.type !== "text" || !block.text) continue;
    const match = /\{"created":\{[^}]*\}\}/.exec(block.text);
    if (!match) continue;
    try {
      const parsed = JSON.parse(match[0]) as { created: Record<string, string> };
      return parsed.created;
    } catch {
      // keep looking
    }
  }
  return {};
}
