import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import readline from "node:readline";

// Where a Figma layer is in FigCraft's copy of its page (spec 48.2e): others' selections and
// comment pins name Figma ids, and FigCraft's import keeps no Figma ids. Both trees keep the
// order of siblings and their names (the same greedy pairing Save to Figma uses, save-plan.ts), so
// a layer is named by its path from the page: `[name, nth]` per step, the nth child of that name.
// FigCraft resolves the path in the open page (`collab.bridge`, a JAgentDesk vendor command).
//
// The path comes from `figma-tree.jsonl` (post-order `[id, name, childCount]`, the DOCUMENT
// last), read as a stream for only the ids asked for; answers are cached per tree file.

export type NodePath = [string, number][];

export interface LocatedNode {
  /** The Figma page (CANVAS) the layer is on. */
  pageId: string;
  /** From the page; empty for the page itself. */
  path: NodePath;
}

interface Hit {
  target: string;
  path: NodePath;
}

interface Open {
  id: string;
  name: string;
  /** Wanted layers under this one, with their paths from it. */
  hits: Hit[] | null;
}

/** Scans one `figma-tree.jsonl` for `wanted`: each found id's page and path. */
export async function locateInTree(
  file: string,
  wanted: ReadonlySet<string>,
): Promise<Map<string, LocatedNode>> {
  const found = new Map<string, LocatedNode>();
  if (wanted.size === 0) return found;
  const stack: Open[] = [];
  const lines = readline.createInterface({
    input: createReadStream(file, { encoding: "utf8" }),
    crlfDelay: Infinity,
  });
  let last: Open | null = null;
  let lastChildren: Open[] = [];
  for await (const raw of lines) {
    if (!raw) continue;
    let entry: [string, string, number];
    try {
      entry = JSON.parse(raw) as [string, string, number];
    } catch {
      continue;
    }
    const [id, name, count] = entry;
    const children = count > 0 && count <= stack.length ? stack.splice(stack.length - count) : [];
    const seen = new Map<string, number>();
    let hits: Hit[] | null = null;
    for (const child of children) {
      const nth = seen.get(child.name) ?? 0;
      seen.set(child.name, nth + 1);
      const step: [string, number] = [child.name, nth];
      if (wanted.has(child.id)) (hits ??= []).push({ target: child.id, path: [step] });
      for (const hit of child.hits ?? [])
        (hits ??= []).push({ target: hit.target, path: [step, ...hit.path] });
    }
    const open: Open = { id, name, hits };
    stack.push(open);
    last = open;
    lastChildren = children;
  }
  // The last line is the DOCUMENT; its children are the pages.
  if (last)
    for (const page of lastChildren) {
      if (wanted.has(page.id)) found.set(page.id, { pageId: page.id, path: [] });
      for (const hit of page.hits ?? []) found.set(hit.target, { pageId: page.id, path: hit.path });
    }
  return found;
}

const MAX_CACHED = 20_000;

/** `locateInTree` with the answers kept per tree file (dropped when the file changes). */
export class NodePaths {
  private readonly cache = new Map<
    string,
    { mtime: number; known: Map<string, LocatedNode | null> }
  >();

  async locate(file: string, ids: Iterable<string>): Promise<Map<string, LocatedNode>> {
    const mtime = await stat(file)
      .then((info) => info.mtimeMs)
      .catch(() => -1);
    const out = new Map<string, LocatedNode>();
    if (mtime < 0) return out;
    let entry = this.cache.get(file);
    if (!entry || entry.mtime !== mtime) {
      entry = { mtime, known: new Map() };
      this.cache.set(file, entry);
    }
    const unknown = new Set<string>();
    for (const id of ids) {
      const known = entry.known.get(id);
      if (known) out.set(id, known);
      else if (known === undefined) unknown.add(id);
    }
    if (unknown.size === 0) return out;
    const found = await locateInTree(file, unknown);
    if (entry.known.size + unknown.size > MAX_CACHED) entry.known.clear();
    for (const id of unknown) {
      const located = found.get(id) ?? null;
      entry.known.set(id, located);
      if (located) out.set(id, located);
    }
    return out;
  }
}
