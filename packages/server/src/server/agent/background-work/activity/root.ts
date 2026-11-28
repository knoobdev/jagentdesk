import { realpath } from "node:fs/promises";
import {
  childrenIndex,
  descendantsOf,
  type ProcessLink,
  type ProcessTableReader,
} from "./process-table.js";

/**
 * ADR-0068 §1: the process a background task's tree hangs from. The pid the provider reported
 * wins. Without one, it is the topmost process that writes one of the task's output files and
 * descends from the agent's own provider process; a process outside that subtree never counts,
 * even when it has the same file open.
 */
export interface FindActivityRootInput {
  reader: ProcessTableReader;
  links: readonly ProcessLink[];
  /** The pid the provider reported for this item, if any. */
  providerPid: number | null;
  /** The agent's provider processes (its CLI or app server). */
  providerProcessIds: readonly number[];
  /** The task's output files: the provider's file and each redirect file. */
  files: readonly string[];
}

export async function findActivityRoot(input: FindActivityRootInput): Promise<number | null> {
  const { links } = input;
  if (input.providerPid !== null && links.some((link) => link.pid === input.providerPid)) {
    return input.providerPid;
  }
  if (input.providerProcessIds.length === 0 || input.files.length === 0) return null;
  const owners = new Set(input.providerProcessIds);
  const candidates = [...descendantsOf(links, input.providerProcessIds)].filter(
    (pid) => !owners.has(pid),
  );
  if (candidates.length === 0) return null;
  const paths = await existingRealPaths(input.files);
  if (paths.length === 0) return null;
  const openers = await input.reader.openers({ pids: candidates, paths });
  if (!openers || openers.length === 0) return null;
  return topmostWriter(links, new Set(openers), owners);
}

/**
 * The writer no other writer is an ancestor of. With several (two unrelated writers), the one
 * whose subtree holds the most writers, then the oldest pid.
 */
export function topmostWriter(
  links: readonly ProcessLink[],
  writers: ReadonlySet<number>,
  owners: ReadonlySet<number>,
): number | null {
  const parentOf = new Map(links.map((link) => [link.pid, link.ppid]));
  const tops: number[] = [];
  for (const writer of writers) {
    let parent = parentOf.get(writer);
    let covered = false;
    const seen = new Set<number>([writer]);
    while (parent !== undefined && !owners.has(parent) && !seen.has(parent)) {
      if (writers.has(parent)) {
        covered = true;
        break;
      }
      seen.add(parent);
      parent = parentOf.get(parent);
    }
    if (!covered) tops.push(writer);
  }
  if (tops.length === 0) return null;
  const children = childrenIndex(links);
  const weight = (pid: number) => {
    let count = 0;
    const queue = [pid];
    while (queue.length > 0) {
      const next = queue.pop() as number;
      if (writers.has(next)) count++;
      queue.push(...(children.get(next) ?? []));
    }
    return count;
  };
  return tops.sort((a, b) => weight(b) - weight(a) || a - b)[0];
}

async function existingRealPaths(files: readonly string[]): Promise<string[]> {
  const resolved = await Promise.all(files.map((file) => realpath(file).catch(() => null)));
  return [...new Set(resolved.filter((path): path is string => path !== null))];
}
