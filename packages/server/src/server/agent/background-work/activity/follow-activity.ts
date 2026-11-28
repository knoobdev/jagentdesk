import type { AgentBackgroundWorkActivityPayload } from "@jagentdesk/protocol/messages";
import type { BackgroundWorkOutputSource } from "../index.js";
import { followBackgroundWorkOutput, type StopFollowing } from "../output-stream.js";
import { MilestoneTracker } from "./milestones.js";
import { createProcessTableReader, type ProcessTableReader } from "./process-table.js";
import { findActivityRoot } from "./root.js";
import { ActivityTreeTracker } from "./tree.js";

/**
 * ADR-0068: follows one background task's activity while a viewer is subscribed — its process
 * tree every 2 s and the milestones in its output — and pushes a snapshot whenever it changes.
 * Nothing runs once the viewer leaves.
 */

export const ACTIVITY_SAMPLE_MS = 2000;
/** Root searches that fail before the tree reads as unavailable instead of still loading. */
const SEARCHES_BEFORE_UNAVAILABLE = 3;
/** Output read for milestones: a smaller tail than the viewer's, it only feeds the parsers. */
const MILESTONE_TAIL_BYTES = 128 * 1024;

export interface ActivityTaskState {
  status: string;
  exitCode: number | null;
  /** The pid the provider reported for this item, if any. */
  providerPid: number | null;
}

export interface ActivityOutputSource {
  id: string;
  source: BackgroundWorkOutputSource;
  /** The file it reads, for finding the process that writes it. */
  path: () => Promise<string | null>;
}

/**
 * The last tree of tasks that ended while someone watched, so opening one later still shows
 * what ran. Daemon-wide, bounded, in memory only.
 */
const FINISHED_TREES_MAX = 100;
type ActivityProcesses = AgentBackgroundWorkActivityPayload["tree"]["processes"];
const finishedTrees = new Map<string, ActivityProcesses>();

function rememberFinishedTree(key: string, processes: ActivityProcesses): void {
  finishedTrees.delete(key);
  finishedTrees.set(key, processes);
  while (finishedTrees.size > FINISHED_TREES_MAX) {
    const oldest = finishedTrees.keys().next().value;
    if (oldest === undefined) break;
    finishedTrees.delete(oldest);
  }
}

export interface FollowBackgroundWorkActivityOptions {
  /** Identifies the task across subscriptions, for its finished tree. */
  cacheKey?: string;
  /** The task's state now; null once it is gone from the store. */
  task: () => ActivityTaskState | null;
  /** The agent's provider processes now. */
  providerProcessIds: () => readonly number[];
  outputs: readonly ActivityOutputSource[];
  onUpdate: (activity: AgentBackgroundWorkActivityPayload) => void;
  reader?: ProcessTableReader;
  intervalMs?: number;
  now?: () => number;
  onSampleError?: (error: unknown) => void;
}

export async function followBackgroundWorkActivity(
  options: FollowBackgroundWorkActivityOptions,
): Promise<StopFollowing> {
  const follower = new ActivityFollower(options);
  await follower.start();
  return () => follower.stop();
}

class ActivityFollower {
  private readonly reader: ProcessTableReader;
  private readonly now: () => number;
  private readonly milestones: MilestoneTracker;
  private readonly outputStops: StopFollowing[] = [];
  private tree: ActivityTreeTracker | null = null;
  private searches = 0;
  private unsupported = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  private lastSent: string | null = null;
  private ticking: Promise<void> | null = null;

  constructor(private readonly options: FollowBackgroundWorkActivityOptions) {
    this.reader = options.reader ?? createProcessTableReader();
    this.now = options.now ?? Date.now;
    this.milestones = new MilestoneTracker(this.now);
  }

  async start(): Promise<void> {
    for (const output of this.options.outputs) {
      const stop = await followBackgroundWorkOutput({
        source: output.source,
        tailBytes: MILESTONE_TAIL_BYTES,
        onChunk: (chunk) => this.milestones.pushOutput(output.id, chunk.chunk, chunk.reset),
        // A source that stops being readable just stops feeding milestones.
        onError: () => undefined,
      }).catch(() => null);
      if (this.stopped) {
        stop?.();
        return;
      }
      if (stop) this.outputStops.push(stop);
    }
    await this.tick();
    this.schedule();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    for (const stop of this.outputStops.splice(0)) stop();
  }

  private schedule(): void {
    if (this.stopped) return;
    this.timer = setTimeout(() => {
      this.ticking = this.tick().finally(() => {
        this.ticking = null;
        this.schedule();
      });
    }, this.options.intervalMs ?? ACTIVITY_SAMPLE_MS);
  }

  private async tick(): Promise<void> {
    if (this.stopped || this.ticking) return;
    const task = this.options.task();
    const running = task?.status === "running";
    try {
      await this.sample(task, running);
    } catch (error) {
      this.options.onSampleError?.(error);
    }
    if (!running && task) this.milestones.finish({ status: task.status, exitCode: task.exitCode });
    if (this.stopped) return;
    const payload = this.payload(running);
    const serialized = JSON.stringify(payload);
    if (serialized === this.lastSent) return;
    this.lastSent = serialized;
    this.options.onUpdate(payload);
  }

  private async sample(task: ActivityTaskState | null, running: boolean): Promise<void> {
    const now = this.now();
    if (!running) {
      if (this.tree && !this.tree.finished) {
        this.tree.finish({ now, exitCode: task?.exitCode ?? null });
      } else if (this.tree && task?.exitCode != null) {
        this.tree.finish({ now, exitCode: task.exitCode });
      }
      return;
    }
    if (this.tree?.finished) return;
    const links = await this.reader.links();
    if (links === null) {
      this.unsupported = true;
      return;
    }
    if (!this.tree) {
      const root = await findActivityRoot({
        reader: this.reader,
        links,
        providerPid: task?.providerPid ?? null,
        providerProcessIds: this.options.providerProcessIds(),
        files: await this.outputPaths(),
      });
      this.searches++;
      if (root === null) return;
      this.tree = new ActivityTreeTracker(root);
    }
    const samples = await this.reader.sample(this.tree.livePids(links));
    this.tree.update({ samples, now: this.now() });
    this.milestones.observeCommands(this.tree.runningCommands());
  }

  private async outputPaths(): Promise<string[]> {
    const paths = await Promise.all(
      this.options.outputs.map((output) => output.path().catch(() => null)),
    );
    return paths.filter((path): path is string => path !== null);
  }

  private payload(running: boolean): AgentBackgroundWorkActivityPayload {
    const now = this.now();
    const progress = this.milestones.progress;
    return {
      tree: this.treePayload(running, now),
      milestones: this.milestones.milestones.map((milestone) => ({ ...milestone })),
      ...(progress ? { progress } : {}),
    };
  }

  private treePayload(running: boolean, now: number): AgentBackgroundWorkActivityPayload["tree"] {
    const { cacheKey } = this.options;
    if (this.tree) {
      const processes = this.tree.snapshot(now);
      if (!running && this.tree.finished && cacheKey) rememberFinishedTree(cacheKey, processes);
      return { status: "available", processes };
    }
    const remembered = !running && cacheKey ? finishedTrees.get(cacheKey) : undefined;
    if (remembered) return { status: "available", processes: remembered };
    if (this.unsupported) return { status: "unavailable", reason: "unsupported", processes: [] };
    if (running && this.searches < SEARCHES_BEFORE_UNAVAILABLE) {
      return { status: "searching", processes: [] };
    }
    return { status: "unavailable", reason: "not-found", processes: [] };
  }
}
