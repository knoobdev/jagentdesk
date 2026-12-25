// `remote_*` jobs on paired desktop devices (ADR-0072 §6, spec 45.3): the code snapshot goes as
// one tar through the resumable file engine, the command runs as a device shell, output and exit
// come back through the shell mirror. Remote tasks (spec 33) consumes this as the
// `remote-devices.exec` port; SSH targets stay with Remote tasks.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { RemoteJobSchema, type RemoteJob } from "@jagentdesk/protocol/remote-exec/rpc-schemas";
import {
  writePrivateFileAtomicSync,
  type DeviceExecPort,
  type DeviceExecTarget,
} from "../../../packages/server/src/server/plugins/builtin/host-api.js";
import type { RemoteDevicesService } from "./service.js";
import type { DeviceActor } from "./sessions.js";
import { DeviceToolError, parseTargetKey } from "./types.js";
import { wakeableSleep } from "./wake.js";

const OUTPUT_TAIL_BYTES = 64 * 1024;
const TARGET_PREFIX = "device:";
/** Newest device jobs kept in `remote-devices/jobs.json`, like Remote tasks' jobs.json (spec 33.6). */
const JOBS_KEPT = 200;

interface JobState {
  job: RemoteJob;
  deviceKey: string;
  actor: DeviceActor;
  shellId: string | null;
  timer: ReturnType<typeof setTimeout> | null;
  waiters: Set<() => void>;
  /** Restored after a daemon restart: the output mirror is empty until read under a session. */
  needsSync: boolean;
}

const ActorSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("agent"), agentId: z.string(), agentTitle: z.string() }),
  z.object({ kind: z.literal("user") }),
]);
/** What survives a daemon restart: the job record, its device, actor and device shell. */
const StoredJobSchema = z.object({
  job: RemoteJobSchema,
  deviceKey: z.string(),
  actor: ActorSchema,
  shellId: z.string().nullable(),
});
const JobsFileSchema = z.object({ v: z.literal(1), jobs: z.array(StoredJobSchema) });

function isTerminal(status: RemoteJob["status"]): boolean {
  return status !== "syncing" && status !== "running";
}

function posixQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

export class DeviceJobs implements DeviceExecPort {
  private readonly states = new Map<string, JobState>();
  private readonly listeners = new Set<(job: RemoteJob) => void>();
  private readonly file: string;

  constructor(
    private readonly service: RemoteDevicesService,
    private readonly home: string,
  ) {
    this.file = path.join(home, "remote-devices", "jobs.json");
    service.shells.onOutput((shell, data) => {
      if (data) return;
      for (const state of this.states.values())
        if (state.shellId === shell.shellId) this.finished(state, shell.exitCode, shell.signal);
    });
    this.restore();
  }

  /**
   * Jobs of the previous daemon run: a running job keeps following its device shell (the device
   * keeps shells and their output across reconnects); a job that was still uploading its
   * snapshot cannot continue and fails.
   */
  private restore(): void {
    if (!existsSync(this.file)) return;
    const parsed = JobsFileSchema.safeParse(JSON.parse(readFileSync(this.file, "utf8")));
    if (!parsed.success) return;
    for (const stored of parsed.data.jobs)
      this.states.set(stored.job.id, {
        ...stored,
        timer: null,
        waiters: new Set(),
        needsSync: false,
      });
    for (const state of this.states.values()) {
      if (isTerminal(state.job.status)) continue;
      if (state.job.status === "syncing" || !state.shellId) {
        this.update(state, {
          status: "failed",
          finishedAtMs: Date.now(),
          error: {
            code: "daemon_restarted",
            message: "The daemon restarted before the job started on the device",
          },
        });
        continue;
      }
      const target = parseTargetKey(state.deviceKey);
      this.service.shells.restore({
        shellId: state.shellId,
        deviceKey: state.deviceKey,
        deviceId: target.deviceId,
        command: state.job.command,
        agentId: state.job.agentId,
        startedAtMs: state.job.startedAtMs ?? state.job.createdAtMs,
      });
      state.needsSync = true;
      this.armTimeout(state);
    }
  }

  private persist(): void {
    const jobs = [...this.states.values()]
      .sort((a, b) => b.job.createdAtMs - a.job.createdAtMs)
      .slice(0, JOBS_KEPT);
    for (const state of this.states.values())
      if (!jobs.includes(state) && isTerminal(state.job.status)) this.states.delete(state.job.id);
    writePrivateFileAtomicSync(
      this.file,
      `${JSON.stringify({
        v: 1,
        jobs: jobs.map(({ job, deviceKey, actor, shellId }) => ({
          job,
          deviceKey,
          actor,
          shellId,
        })),
      })}\n`,
    );
  }

  private armTimeout(state: JobState): void {
    if (state.timer) clearTimeout(state.timer);
    const startedAtMs = state.job.startedAtMs ?? Date.now();
    const remaining = Math.max(0, startedAtMs + state.job.timeoutMs - Date.now());
    state.timer = setTimeout(() => {
      // Only the write to disk can fail here; the job already reads as timed out in memory.
      void this.kill(state, "timed_out").catch(() => {});
    }, remaining);
    state.timer.unref?.();
  }

  /** Reads the device's retained output of a job whose mirror is behind (restored, or it missed some). */
  private async syncRestored(state: JobState): Promise<void> {
    if (!state.shellId) return;
    if (!state.needsSync && !this.service.shells.get(state.shellId)?.behind) return;
    try {
      await this.service.syncShell(state.actor, state.shellId);
      state.needsSync = false;
    } catch {
      // Offline or refused: the job keeps its last known state until the next call.
    }
  }

  get(jobId: string): RemoteJob | null {
    const state = this.states.get(jobId);
    return state ? { ...state.job } : null;
  }

  onJobUpdated(listener: (job: RemoteJob) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  targets(): DeviceExecTarget[] {
    return this.service
      .list()
      .filter(
        (view) =>
          view.formFactor === "desktop" &&
          view.capabilities.includes("shell") &&
          view.capabilities.includes("files") &&
          view.fileRoots.length > 0,
      )
      .map((view) => ({
        serverId: `${TARGET_PREFIX}${view.key}`,
        label: view.name,
        platform: view.platform,
        online: view.online,
      }));
  }

  owns(jobId: string): boolean {
    return this.states.has(jobId);
  }

  async run(input: Parameters<DeviceExecPort["run"]>[0]): Promise<RemoteJob> {
    if (!input.serverId.startsWith(TARGET_PREFIX))
      throw new DeviceToolError("bad_target", "Not a device target");
    const deviceKey = input.serverId.slice(TARGET_PREFIX.length);
    const view = this.service.get(deviceKey);
    if (!view) throw new DeviceToolError("not_found", `Unknown device ${deviceKey}`);
    const busy = [...this.states.values()].find(
      (state) =>
        state.job.workspacePath === input.workspacePath &&
        state.deviceKey === deviceKey &&
        !isTerminal(state.job.status),
    );
    if (busy)
      throw Object.assign(
        new DeviceToolError("job_running", `A job is already running here: ${busy.job.id}`),
        { details: { jobId: busy.job.id } },
      );
    const now = Date.now();
    const job: RemoteJob = {
      id: `djb_${randomBytes(9).toString("base64url")}`,
      serverId: input.serverId,
      serverLabel: view.name,
      workspacePath: input.workspacePath,
      workspaceKey: input.workspaceKey,
      snapshotId: null,
      command: input.command,
      status: "syncing",
      exitCode: null,
      error: null,
      agentId: input.agentId,
      sync: null,
      outputBytes: 0,
      outputTruncated: false,
      createdAtMs: now,
      startedAtMs: null,
      finishedAtMs: null,
      timeoutMs: input.timeoutMs,
      ...(input.files === null ? { noCode: true } : {}),
    };
    const actor: DeviceActor = input.agentId
      ? { kind: "agent", agentId: input.agentId, agentTitle: input.agentTitle }
      : { kind: "user" };
    const state: JobState = {
      job,
      deviceKey,
      actor,
      shellId: null,
      timer: null,
      waiters: new Set(),
      needsSync: false,
    };
    this.states.set(job.id, state);
    this.persist();
    void this.execute(state, input, view.platform, view.fileRoots[0]!.path).catch(
      (error: unknown) => {
        this.update(state, {
          status: "failed",
          finishedAtMs: Date.now(),
          error: {
            code: error instanceof DeviceToolError ? error.code : "device_error",
            message: error instanceof Error ? error.message : String(error),
          },
        });
      },
    );
    return { ...job };
  }

  private async execute(
    state: JobState,
    input: Parameters<DeviceExecPort["run"]>[0],
    platform: string,
    root: string,
  ) {
    const windows = platform === "windows";
    const join = windows ? path.win32.join : path.posix.join;
    const jobDir = join(root, ".jagentdesk-jobs", state.job.id);
    const srcDir = join(jobDir, "src");
    const remoteTar = join(jobDir, "snapshot.tar");
    let script: string;
    if (input.files) {
      const localDir = path.join(this.home, "remote-devices", "jobs");
      await mkdir(localDir, { recursive: true });
      const localTar = path.join(localDir, `${state.job.id}.tar`);
      const { writeTar } = await import("./tar.js");
      try {
        const archive = await writeTar(localTar, input.files);
        const transfer = await this.service.filePush(
          state.actor,
          state.deviceKey,
          localTar,
          remoteTar,
          true,
        );
        if (transfer.state !== "done")
          throw new DeviceToolError("sync_failed", transfer.error ?? "Upload failed");
        this.update(state, {
          snapshotId: `dsn_${state.job.id.slice(4)}`,
          sync: {
            snapshotId: `dsn_${state.job.id.slice(4)}`,
            filesTotal: input.files.length,
            filesUploaded: input.files.length - archive.skipped.length,
            filesDeleted: 0,
            bytesUploaded: transfer.size,
            excludedSecrets: input.excludedSecrets,
            skipped: [...input.skipped, ...archive.skipped],
          },
        });
      } finally {
        await rm(localTar, { force: true });
      }
      script = windows
        ? `if not exist "${srcDir}" mkdir "${srcDir}" && cd /d "${srcDir}" && tar -xf "${remoteTar}" && del "${remoteTar}" && ${input.command}`
        : `mkdir -p ${posixQuote(srcDir)} && cd ${posixQuote(srcDir)} && tar -xf ${posixQuote(remoteTar)} && rm -f ${posixQuote(remoteTar)} && ${input.command}`;
    } else {
      script = windows
        ? `if not exist "${srcDir}" mkdir "${srcDir}" && cd /d "${srcDir}" && ${input.command}`
        : `mkdir -p ${posixQuote(srcDir)} && cd ${posixQuote(srcDir)} && ${input.command}`;
    }
    const shellId = await this.service.shellStart(state.actor, state.deviceKey, {
      command: script,
    });
    state.shellId = shellId;
    this.update(state, { status: "running", startedAtMs: Date.now() });
    this.armTimeout(state);
    // The shell may have finished before its id was recorded.
    const shell = this.service.shells.get(shellId);
    if (shell && !shell.running) this.finished(state, shell.exitCode, shell.signal);
  }

  private finished(state: JobState, exitCode: number | null, signal: string | null): void {
    if (isTerminal(state.job.status)) return;
    if (state.timer) clearTimeout(state.timer);
    const shell = state.shellId ? this.service.shells.get(state.shellId) : null;
    this.update(state, {
      status: exitCode === 0 ? "succeeded" : "failed",
      exitCode,
      finishedAtMs: Date.now(),
      outputBytes: Math.max(shell?.totalBytes ?? 0, state.job.outputBytes),
      ...(signal && exitCode === null
        ? { error: { code: "signal", message: `Ended by ${signal}` } }
        : {}),
    });
  }

  private async kill(state: JobState, status: "stopped" | "timed_out"): Promise<void> {
    if (isTerminal(state.job.status)) return;
    if (state.timer) clearTimeout(state.timer);
    if (state.shellId) {
      await this.service
        .shellControl(state.actor, state.shellId, { kind: "kill", signal: "SIGTERM" })
        .catch(() => {});
      const shellId = state.shellId;
      setTimeout(() => {
        if (this.service.shells.get(shellId)?.running)
          void this.service
            .shellControl(state.actor, shellId, { kind: "kill", signal: "SIGKILL" })
            .catch(() => {});
      }, 10_000).unref?.();
    }
    const shell = state.shellId ? this.service.shells.get(state.shellId) : null;
    this.update(state, {
      status,
      finishedAtMs: Date.now(),
      outputBytes: Math.max(shell?.totalBytes ?? 0, state.job.outputBytes),
    });
  }

  private update(state: JobState, patch: Partial<RemoteJob>): void {
    state.job = { ...state.job, ...patch };
    if (isTerminal(state.job.status)) {
      if (state.timer) clearTimeout(state.timer);
      state.timer = null;
      for (const wake of state.waiters) wake();
      state.waiters.clear();
    }
    this.persist();
    const job = { ...state.job };
    for (const listener of this.listeners) listener(job);
  }

  private require(jobId: string): JobState {
    const state = this.states.get(jobId);
    if (!state) throw new DeviceToolError("not_found", `Unknown job ${jobId}`);
    if (state.shellId) {
      const shell = this.service.shells.get(state.shellId);
      // A restored mirror starts empty; keep the persisted count until it caught up.
      if (shell)
        state.job = {
          ...state.job,
          outputBytes: Math.max(shell.totalBytes, state.needsSync ? state.job.outputBytes : 0),
        };
    }
    return state;
  }

  async wait(jobId: string, waitMs: number) {
    await this.syncRestored(this.require(jobId));
    const state = this.require(jobId);
    if (!isTerminal(state.job.status)) {
      const sleep = wakeableSleep(waitMs);
      state.waiters.add(sleep.wake);
      await sleep.promise;
      state.waiters.delete(sleep.wake);
    }
    const current = this.require(jobId);
    const tail = current.shellId
      ? await this.service.shellOutput(current.shellId, undefined, OUTPUT_TAIL_BYTES)
      : null;
    return {
      job: { ...current.job },
      output: tail?.text ?? "",
      outputOffset: tail?.offset ?? 0,
      outputTruncatedHead: (tail?.offset ?? 0) > 0,
    };
  }

  async output(jobId: string, offset: number, limit: number) {
    await this.syncRestored(this.require(jobId));
    const state = this.require(jobId);
    if (!state.shellId)
      return {
        chunk: "",
        offset,
        nextOffset: offset,
        totalBytes: 0,
        complete: isTerminal(state.job.status),
      };
    const slice = await this.service.shellOutput(state.shellId, offset, limit);
    return {
      chunk: slice.text,
      offset: slice.offset,
      nextOffset: slice.nextOffset,
      totalBytes: slice.totalBytes,
      complete: isTerminal(state.job.status) && slice.nextOffset >= slice.totalBytes,
    };
  }

  async stop(jobId: string): Promise<RemoteJob> {
    const state = this.require(jobId);
    await this.kill(state, "stopped");
    return { ...state.job };
  }

  jobs(workspacePath: string | undefined, limit: number): RemoteJob[] {
    return [...this.states.values()]
      .map((state) => state.job)
      .filter((job) => !workspacePath || job.workspacePath === workspacePath)
      .sort((a, b) => b.createdAtMs - a.createdAtMs)
      .slice(0, limit);
  }
}
