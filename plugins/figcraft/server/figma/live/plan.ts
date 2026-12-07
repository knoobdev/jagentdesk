import type { FigcraftFigmaNotSaved } from "@jagentdesk/protocol/figcraft/rpc-schemas";
import type { FigcraftDocumentJson, FigcraftDocumentNode } from "../../engine.js";
import { treeOrder } from "../save-plan.js";
import type { KiwiSchema, KiwiValue } from "./kiwi.js";
import { parseGuid } from "./session.js";

// Save to Figma over Live sync (spec 48.3b): the same diff as the official path (updates in tree
// order, created layers parents first, deletions topmost only), as Kiwi NodeChanges with Figma's
// wire field names (figma-kiwi-protocol `lib/builder.mjs` and its `lat.md` notes) instead of
// Plugin API scripts. A created layer keeps a FigCraft-id reference until it is sent: its guid
// takes the sending connection's sessionID then, so a Retry on a new connection still creates it
// in its own namespace. A field the server's schema does not have goes to "Not saved to Figma".

export type GuidRef = { figma: string } | { created: number };

export interface LiveOp {
  kind: "update" | "create" | "delete";
  fcId: number;
  name: string;
  guid: GuidRef;
  parent?: GuidRef;
  position?: string;
  /** NodeChange fields other than guid / parentIndex. */
  fields: Record<string, KiwiValue>;
}

export interface LivePlan {
  ops: LiveOp[];
  notSaved: FigcraftFigmaNotSaved[];
}

const TYPE: Record<string, string> = {
  frame: "FRAME",
  rectangle: "ROUNDED_RECTANGLE",
  ellipse: "ELLIPSE",
  text: "TEXT",
  component: "SYMBOL",
  line: "LINE",
  polygon: "REGULAR_POLYGON",
  star: "STAR",
};

interface FcPaint {
  type?: string;
  color?: { r: number; g: number; b: number; a?: number };
  opacity?: number;
  visible?: boolean;
}

function paints(value: unknown): KiwiValue[] | string {
  const out: KiwiValue[] = [];
  for (const paint of (Array.isArray(value) ? value : []) as FcPaint[]) {
    if (paint.type !== "solid" || !paint.color)
      return `${paint.type ?? "unknown"} paints are not saved to Figma yet`;
    out.push({
      type: "SOLID",
      color: { r: paint.color.r, g: paint.color.g, b: paint.color.b, a: paint.color.a ?? 1 },
      opacity: paint.opacity ?? 1,
      visible: paint.visible !== false,
      blendMode: "NORMAL",
    });
  }
  return out;
}

/** NodeChange fields for one changed FigCraft property, or the reason it cannot be saved. */
// oxlint-disable-next-line complexity -- one branch per property
function fieldsFor(
  key: string,
  node: FigcraftDocumentNode,
): Record<string, KiwiValue> | string | null {
  const value = node[key];
  switch (key) {
    case "name":
      return { name: String(value ?? "") };
    case "visible":
      return { visible: value !== false };
    case "opacity":
      return { opacity: typeof value === "number" ? value : 1 };
    case "transform": {
      const t = Array.isArray(value) ? (value as number[]) : [1, 0, 0, 1, 0, 0];
      return {
        transform: {
          m00: t[0] ?? 1,
          m01: t[2] ?? 0,
          m02: t[4] ?? 0,
          m10: t[1] ?? 0,
          m11: t[3] ?? 1,
          m12: t[5] ?? 0,
        },
      };
    }
    case "width":
    case "height":
      return {
        size: {
          x: Math.max(Number(node.width ?? 0), 0.01),
          y: Math.max(Number(node.height ?? 0), 0.01),
        },
      };
    case "characters":
      return { textData: { characters: String(value ?? "") } };
    case "style": {
      const style = (value ?? {}) as {
        font_family?: string;
        font_style?: string;
        font_size?: number;
      };
      return {
        fontSize: style.font_size ?? 12,
        fontName: {
          family: style.font_family ?? "Inter",
          style: style.font_style ?? "Regular",
          postscript: "",
        },
      };
    }
    case "fills":
    case "strokes": {
      const converted = paints(value);
      if (typeof converted === "string") return converted;
      return { [key === "fills" ? "fillPaints" : "strokePaints"]: converted };
    }
    case "stroke_weight":
      return { strokeWeight: typeof value === "number" ? value : 1 };
    case "corner_radius":
      return Array.isArray(value)
        ? "Per-corner radii are not saved over Live sync yet"
        : { cornerRadius: Number(value ?? 0) };
    case "layout": {
      const layout = (value ?? null) as { mode?: string; gap?: number; padding?: number[] } | null;
      if (layout?.mode === "grid") return "Grid layout is not saved to Figma yet";
      if (!layout?.mode || layout.mode === "none") return { stackMode: "NONE" };
      const [top, right, bottom, left] = layout.padding ?? [0, 0, 0, 0];
      return {
        stackMode: layout.mode === "horizontal" ? "HORIZONTAL" : "VERTICAL",
        stackSpacing: layout.gap ?? 0,
        stackVerticalPadding: top ?? 0,
        stackPaddingRight: right ?? 0,
        stackPaddingBottom: bottom ?? 0,
        stackHorizontalPadding: left ?? 0,
      };
    }
    case "id":
    case "parent":
    case "children":
    case "type":
      return null;
    default:
      return `FigCraft property ${key} has no Figma equivalent here`;
  }
}

const CREATE_KEYS = [
  "name",
  "width",
  "transform",
  "characters",
  "style",
  "fills",
  "strokes",
  "stroke_weight",
  "corner_radius",
  "opacity",
  "visible",
  "layout",
];

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Sibling positions after every existing one ("~" sorts after Figma's letters and digits). */
function createdPosition(index: number): string {
  return `~${index.toString(36).padStart(3, "0")}`;
}

// oxlint-disable-next-line complexity -- the three passes of the diff
export function planLiveSave(input: {
  baseline: FigcraftDocumentJson;
  current: FigcraftDocumentJson;
  idMap: Record<string, string>;
}): LivePlan {
  const { baseline, current, idMap } = input;
  const ops: LiveOp[] = [];
  const notSaved: FigcraftFigmaNotSaved[] = [];
  const order = treeOrder(current);
  const collect = (node: FigcraftDocumentNode, keys: string[], figmaId: string | null) => {
    const fields: Record<string, KiwiValue> = {};
    for (const key of keys) {
      const result = fieldsFor(key, node);
      if (result === null) continue;
      if (typeof result === "string") {
        notSaved.push({ nodeId: figmaId, nodeName: node.name ?? `#${node.id}`, reason: result });
        continue;
      }
      Object.assign(fields, result);
    }
    return fields;
  };

  for (const id of order) {
    const before = baseline.nodes[String(id)];
    const after = current.nodes[String(id)];
    if (!before || !after || after.type === "page") continue;
    const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(
      (key) => !same(before[key], after[key]),
    );
    if (changed.length === 0) continue;
    const figmaId = idMap[String(id)];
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
    const fields = collect(after, changed, figmaId);
    if (Object.keys(fields).length === 0) continue;
    ops.push({
      kind: "update",
      fcId: id,
      name: after.name ?? figmaId,
      guid: { figma: figmaId },
      fields,
    });
  }

  const created = new Set<number>();
  let createdIndex = 0;
  for (const id of order) {
    if (baseline.nodes[String(id)]) continue;
    const node = current.nodes[String(id)];
    if (!node || node.type === "page") continue;
    const type = TYPE[node.type];
    const parentId = node.parent;
    const parentFigma = parentId !== undefined ? idMap[String(parentId)] : undefined;
    const parentCreated = parentId !== undefined && created.has(parentId);
    if (!type) {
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
    const fields = collect(
      node,
      CREATE_KEYS.filter((key) => node[key] !== undefined),
      null,
    );
    ops.push({
      kind: "create",
      fcId: id,
      name: node.name ?? `#${id}`,
      guid: { created: id },
      parent: parentCreated ? { created: parentId as number } : { figma: parentFigma as string },
      position: createdPosition(createdIndex++),
      fields: { phase: "CREATED", type, visible: true, opacity: 1, ...fields },
    });
  }

  for (const id of treeOrder(baseline)) {
    if (current.nodes[String(id)]) continue;
    const node = baseline.nodes[String(id)];
    if (!node || node.type === "page") continue;
    if (node.parent !== undefined && !current.nodes[String(node.parent)]) continue;
    const figmaId = idMap[String(id)];
    if (!figmaId) continue;
    ops.push({
      kind: "delete",
      fcId: id,
      name: node.name ?? figmaId,
      guid: { figma: figmaId },
      fields: { phase: "REMOVED" },
    });
  }
  return { ops, notSaved };
}

/** Fields of `NodeChange` in the server's schema; anything else is reported, not sent. */
export function nodeChangeFields(schema: KiwiSchema): Set<string> {
  const def = schema.defs.find((entry) => entry.name === "NodeChange");
  return new Set(def?.fields.map((field) => field.name) ?? []);
}

/**
 * The NodeChanges of one batch for a connection: created guids take `sessionID` and fresh local
 * ids from `nextLocalID`; references to layers made earlier resolve through `created` (FigCraft
 * id → Figma id, filled in as batches are acknowledged).
 */
export function materialize(input: {
  ops: LiveOp[];
  sessionID: number;
  nextLocalID: () => number;
  created: Record<string, string>;
  allowed: Set<string>;
  notSaved: FigcraftFigmaNotSaved[];
}): { nodeChanges: KiwiValue[]; made: Record<string, string> } {
  const made: Record<string, string> = {};
  const resolve = (ref: GuidRef): string => {
    if ("figma" in ref) return ref.figma;
    const key = String(ref.created);
    const known = made[key] ?? input.created[key];
    if (known) return known;
    const id = `${input.sessionID}:${input.nextLocalID()}`;
    made[key] = id;
    return id;
  };
  const nodeChanges = input.ops.map((op) => {
    const change: Record<string, KiwiValue> = { guid: parseGuid(resolve(op.guid)) };
    if (op.parent)
      change.parentIndex = { guid: parseGuid(resolve(op.parent)), position: op.position ?? "~" };
    for (const [key, value] of Object.entries(op.fields)) {
      if (input.allowed.has(key)) change[key] = value;
      else if (key !== "phase" || op.kind !== "update")
        input.notSaved.push({
          nodeId: "figma" in op.guid ? op.guid.figma : null,
          nodeName: op.name,
          reason: `Figma's sync schema has no ${key}`,
        });
    }
    return change;
  });
  return { nodeChanges, made };
}
