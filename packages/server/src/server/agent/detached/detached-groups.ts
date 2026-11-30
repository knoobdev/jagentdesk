/**
 * ADR-0073 §6: from the current user's process table and the one variable read per process,
 * the groups of processes an agent left running outside every tree the daemon knows.
 *
 * A process belongs to agent A when its environment says `JAGENTDESK_AGENT_ID=A`. On macOS the
 * kernel withholds the environment of platform binaries (`/bin/zsh launch.sh`), so from each
 * such process the group climbs through parents that are A's or whose environment was withheld,
 * up to the launcher, then takes the launcher's whole subtree. A parent showing another agent's
 * id, or none, stops the climb; so does PID 1 and anything attached.
 */

export interface DetachedProcessEntry {
  pid: number;
  ppid: number;
  pgid: number | null;
}

export interface DetachedGroupInput {
  /** The current user's processes. */
  table: readonly DetachedProcessEntry[];
  /** `JAGENTDESK_AGENT_ID` of each process that has it. */
  values: ReadonlyMap<number, string>;
  /** Processes whose environment the kernel withheld. */
  hiddenEnv: ReadonlySet<number>;
  /** Processes in a tree the daemon already shows: its own, providers', background work. */
  attached: ReadonlySet<number>;
  agentId: string;
}

export interface DetachedProcessGroup {
  /** The launcher: the topmost process of the group. */
  root: number;
  pgid: number | null;
  /** Launcher first, then the rest in tree order. */
  pids: number[];
  /** Processes that showed the agent's id themselves. */
  carriers: number[];
}

export function groupDetached(input: DetachedGroupInput): DetachedProcessGroup[] {
  const { table, values, attached, agentId } = input;
  const byPid = new Map(table.map((entry) => [entry.pid, entry]));
  const children = childrenOf(table);
  const carriers = table
    .map((entry) => entry.pid)
    .filter((pid) => pid > 1 && values.get(pid) === agentId && !attached.has(pid));
  const roots = new Set(carriers.map((pid) => launcherOf(pid, byPid, input)));
  const groups = new Map<number, number[]>();
  for (const root of roots) groups.set(root, treeOf(root, children, input));
  dropNestedRoots(groups);
  mergeProcessGroups(groups, byPid);
  const carrierSet = new Set(carriers);
  return [...groups]
    .map(([root, pids]) => ({
      root,
      pgid: byPid.get(root)?.pgid ?? null,
      pids,
      carriers: pids.filter((pid) => carrierSet.has(pid)),
    }))
    .filter((group) => group.carriers.length > 0)
    .sort((a, b) => a.root - b.root);
}

function childrenOf(table: readonly DetachedProcessEntry[]): Map<number, number[]> {
  const children = new Map<number, number[]>();
  for (const entry of table) {
    if (entry.pid === entry.ppid) continue;
    const list = children.get(entry.ppid) ?? [];
    list.push(entry.pid);
    children.set(entry.ppid, list);
  }
  return children;
}

/** Climbs from a carrier through parents that are the agent's or withheld their environment. */
function launcherOf(
  pid: number,
  byPid: ReadonlyMap<number, DetachedProcessEntry>,
  input: DetachedGroupInput,
): number {
  const climbable = (parent: number) =>
    parent > 1 &&
    byPid.has(parent) &&
    !input.attached.has(parent) &&
    (input.values.get(parent) === input.agentId || input.hiddenEnv.has(parent));
  let root = pid;
  const seen = new Set([root]);
  for (;;) {
    const parent = byPid.get(root)?.ppid;
    if (parent === undefined || seen.has(parent) || !climbable(parent)) return root;
    seen.add(parent);
    root = parent;
  }
}

/** The launcher and everything under it, less attached processes and other agents' subtrees. */
function treeOf(
  root: number,
  children: ReadonlyMap<number, number[]>,
  input: DetachedGroupInput,
): number[] {
  const pids: number[] = [];
  const queue = [root];
  while (queue.length > 0) {
    const pid = queue.shift() as number;
    if (pids.includes(pid) || input.attached.has(pid)) continue;
    const value = input.values.get(pid);
    if (value !== undefined && value !== input.agentId) continue;
    pids.push(pid);
    queue.push(...(children.get(pid) ?? []));
  }
  return pids;
}

/** A root inside another group's tree (the climb stopped below that launcher) is not a group. */
function dropNestedRoots(groups: Map<number, number[]>): void {
  for (const root of Array.from(groups.keys())) {
    for (const [other, pids] of groups) {
      if (other !== root && pids.includes(root)) {
        groups.delete(root);
        break;
      }
    }
  }
}

/**
 * Orphans of one process group (`a & b & disown` from one script) join the group of their
 * process group's leader when the leader is alive in it.
 */
function mergeProcessGroups(
  groups: Map<number, number[]>,
  byPid: ReadonlyMap<number, DetachedProcessEntry>,
): void {
  const groupOfPid = new Map<number, number>();
  for (const [root, pids] of groups) for (const pid of pids) groupOfPid.set(pid, root);
  for (const root of Array.from(groups.keys())) {
    const pgid = byPid.get(root)?.pgid ?? null;
    if (pgid === null || pgid === root) continue;
    const target = groupOfPid.get(pgid);
    const into = target === undefined || target === root ? undefined : groups.get(target);
    if (!into || target === undefined) continue;
    const moved = groups.get(root) ?? [];
    into.push(...moved);
    for (const pid of moved) groupOfPid.set(pid, target);
    groups.delete(root);
  }
}

/** The pids under `roots`, roots included. */
export function subtreeOf(
  table: readonly DetachedProcessEntry[],
  roots: Iterable<number>,
): Set<number> {
  const children = childrenOf(table);
  const present = new Set(table.map((entry) => entry.pid));
  const seen = new Set<number>();
  const queue = Array.from(roots).filter((pid) => present.has(pid) && pid > 1);
  while (queue.length > 0) {
    const pid = queue.pop() as number;
    if (seen.has(pid)) continue;
    seen.add(pid);
    queue.push(...(children.get(pid) ?? []));
  }
  return seen;
}
