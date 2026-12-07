import { createHash } from "node:crypto";
import type { FigcraftDocumentJson, FigcraftDocumentNode } from "../engine.js";

// What Save to Figma (spec 48.3b, live/plan.ts) compares: the compact baseline and the
// FigCraft id → Figma id map. FigCraft renumbers nodes on import, so the map comes from a
// parallel walk of the Figma tree (`figma-tree.jsonl`) and its FigCraft import (`mapFigmaIds`).

/** `format` of a compact baseline (spec 48.2c): a Figma file's full FigCraft JSON was 106 MB. */
export const COMPACT_BASELINE_FORMAT = "figcraft-baseline-compact-1";

/** Properties Save to Figma turns into NodeChanges (live/plan.ts), kept as they are. */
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
