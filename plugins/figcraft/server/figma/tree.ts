import type { FigmaRestNode } from "./save-plan.js";

// `figma-tree.jsonl` beside a Figma working copy: one `[id, name, childCount]` line per node in
// post-order (children before their parent, in page order), the DOCUMENT last. Save to Figma
// builds its FigCraft id → Figma id map from it the first time it runs, so the import never has to
// keep the tree of a 1.75 M-node file in memory.

/** The tree back as nested nodes (`id`, `name`, `children`); null when the file is damaged. */
export function readTree(text: string): FigmaRestNode | null {
  const stack: FigmaRestNode[] = [];
  for (const raw of text.split("\n")) {
    if (!raw.trim()) continue;
    const [id, name, count] = JSON.parse(raw) as [string, string, number];
    if (count > stack.length) return null;
    const children = count > 0 ? stack.splice(stack.length - count, count) : [];
    stack.push({ id, name, ...(count > 0 ? { children } : {}) });
  }
  return stack.length === 1 ? stack[0] : null;
}
