// Sensitive write actions (spec 45.3): pressing a control labelled Send, Pay, Buy, Delete,
// Transfer, Confirm payment… (or the Vietnamese equivalents) needs the JAgentDesk permission card
// first. Detection reads the UI tree; devices without one cannot be checked by label.
import type { DeviceUiNode } from "@jagentdesk/protocol/remote-devices/wire";

/** Whole-word (or whole-phrase) labels, lower case, accents kept for Vietnamese. */
const SENSITIVE_LABELS = [
  "send",
  "pay",
  "pay now",
  "buy",
  "buy now",
  "purchase",
  "place order",
  "checkout",
  "check out",
  "delete",
  "remove",
  "transfer",
  "send money",
  "confirm payment",
  "confirm purchase",
  "confirm transfer",
  "submit payment",
  "subscribe",
  "gửi",
  "thanh toán",
  "mua",
  "mua ngay",
  "đặt hàng",
  "xoá",
  "xóa",
  "chuyển tiền",
  "chuyển khoản",
  "xác nhận thanh toán",
  "xác nhận chuyển khoản",
];

function normalize(text: string): string {
  return text.normalize("NFC").toLowerCase().replace(/\s+/g, " ").trim();
}

/** The sensitive label `text` matches as a whole word or phrase, or null. */
export function sensitiveLabel(text: string | undefined): string | null {
  if (!text) return null;
  const value = normalize(text);
  if (value.length === 0 || value.length > 80) return null;
  for (const label of SENSITIVE_LABELS) {
    if (value === label) return label;
    // Word boundaries that also work for Vietnamese letters.
    const pattern = new RegExp(
      `(^|[^\\p{L}\\p{N}])${label.replace(/ /g, "\\s")}($|[^\\p{L}\\p{N}])`,
      "u",
    );
    if (pattern.test(value)) return label;
  }
  return null;
}

function nodeLabel(node: DeviceUiNode): string | null {
  return sensitiveLabel(node.text) ?? sensitiveLabel(node.label) ?? sensitiveLabel(node.value);
}

function contains(node: DeviceUiNode, x: number, y: number): boolean {
  const { bounds } = node;
  return (
    x >= bounds.x && y >= bounds.y && x < bounds.x + bounds.width && y < bounds.y + bounds.height
  );
}

export interface SensitiveHit {
  /** The matched word or phrase (`pay`, `xoá`). */
  label: string;
  /** What the control says (`Pay now`), for the permission card. */
  text: string;
}

function hit(node: DeviceUiNode, label: string): SensitiveHit {
  return { label, text: (node.text ?? node.label ?? node.value ?? label).trim().slice(0, 80) };
}

/**
 * The sensitive control under (x, y) in device pixels: the smallest node containing the point,
 * or one of its ancestors when it is the clickable control that owns the point.
 */
export function sensitiveAtPoint(nodes: DeviceUiNode[], x: number, y: number): SensitiveHit | null {
  const hits = nodes
    .filter((node) => contains(node, x, y))
    .sort((a, b) => a.bounds.width * a.bounds.height - b.bounds.width * b.bounds.height);
  const byId = new Map(nodes.map((node) => [node.id, node]));
  for (const candidate of hits.slice(0, 3)) {
    let current: DeviceUiNode | undefined = candidate;
    for (let depth = 0; current && depth < 4; depth++) {
      const label = nodeLabel(current);
      if (label) return hit(current, label);
      if (current.clickable) break;
      current = current.parentId ? byId.get(current.parentId) : undefined;
    }
  }
  return null;
}

export function sensitiveNode(node: DeviceUiNode): SensitiveHit | null {
  const label = nodeLabel(node);
  return label ? hit(node, label) : null;
}
