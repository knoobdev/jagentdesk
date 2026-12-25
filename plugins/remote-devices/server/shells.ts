// Shells on devices (docs/remote-devices-protocol.md § Shell). The daemon mirrors each shell's
// output in memory (last 8 MiB) from `device.shell.output` frames, and catches up with
// `device.shell.read` when frames were missed while the device was offline.
import { randomBytes } from "node:crypto";
import { wakeableSleep } from "./wake.js";

const RETAINED_BYTES = 8 * 1024 * 1024;

export interface ShellRecord {
  shellId: string;
  deviceKey: string;
  deviceId: string;
  command: string;
  agentId: string | null;
  pty: boolean;
  startedAtMs: number;
  running: boolean;
  exitCode: number | null;
  signal: string | null;
  /** Bytes of output seen so far (device offsets). */
  totalBytes: number;
  /** Offset of the first byte still in `chunks`. */
  firstOffset: number;
  chunks: Buffer[];
  retainedBytes: number;
  /** Output is missing here that the device may still hold; read it under a session with `shell`. */
  behind: boolean;
}

export interface ShellOutputSlice {
  shellId: string;
  offset: number;
  nextOffset: number;
  totalBytes: number;
  /** Bytes before `offset` that are no longer available. */
  truncatedHead: boolean;
  running: boolean;
  exitCode: number | null;
  text: string;
}

export class ShellTable {
  private readonly shells = new Map<string, ShellRecord>();
  private readonly listeners = new Set<(shell: ShellRecord, data: Buffer | null) => void>();
  private readonly exitWaiters = new Map<string, Set<() => void>>();

  create(params: {
    deviceKey: string;
    deviceId: string;
    command: string;
    agentId: string | null;
    pty: boolean;
  }): ShellRecord {
    const record: ShellRecord = {
      shellId: `sh_${randomBytes(9).toString("base64url")}`,
      ...params,
      startedAtMs: Date.now(),
      running: true,
      exitCode: null,
      signal: null,
      totalBytes: 0,
      firstOffset: 0,
      chunks: [],
      retainedBytes: 0,
      behind: false,
    };
    this.shells.set(record.shellId, record);
    return record;
  }

  /**
   * A shell the daemon started before it restarted (a persisted device job). The mirror is empty
   * until the device's retained output is read again (`RemoteDevicesService.syncShell`).
   */
  restore(params: {
    shellId: string;
    deviceKey: string;
    deviceId: string;
    command: string;
    agentId: string | null;
    startedAtMs: number;
  }): ShellRecord {
    const existing = this.shells.get(params.shellId);
    if (existing) return existing;
    const record: ShellRecord = {
      ...params,
      pty: false,
      running: true,
      exitCode: null,
      signal: null,
      totalBytes: 0,
      firstOffset: 0,
      chunks: [],
      retainedBytes: 0,
      behind: false,
    };
    this.shells.set(record.shellId, record);
    return record;
  }

  get(shellId: string): ShellRecord | null {
    return this.shells.get(shellId) ?? null;
  }

  list(deviceKey?: string): ShellRecord[] {
    return [...this.shells.values()].filter((shell) => !deviceKey || shell.deviceKey === deviceKey);
  }

  /** Live output or a `shell.read` answer. Returns false when there is a gap before `offset`. */
  append(shellId: string, offset: number, data: Uint8Array): boolean {
    const shell = this.shells.get(shellId);
    if (!shell) return true;
    if (offset > shell.totalBytes) {
      shell.behind = true;
      return false;
    }
    const skip = shell.totalBytes - offset;
    if (skip >= data.length) return true;
    const fresh = Buffer.from(data.subarray(skip));
    shell.chunks.push(fresh);
    shell.retainedBytes += fresh.length;
    shell.totalBytes += fresh.length;
    while (shell.retainedBytes > RETAINED_BYTES && shell.chunks.length > 1) {
      const dropped = shell.chunks.shift()!;
      shell.retainedBytes -= dropped.length;
      shell.firstOffset += dropped.length;
    }
    for (const listener of this.listeners) listener(shell, fresh);
    return true;
  }

  exited(shellId: string, exitCode: number | null, signal: string | null): void {
    const shell = this.shells.get(shellId);
    if (!shell || !shell.running) return;
    shell.running = false;
    shell.exitCode = exitCode;
    shell.signal = signal;
    for (const listener of this.listeners) listener(shell, null);
    for (const wake of this.exitWaiters.get(shellId) ?? []) wake();
    this.exitWaiters.delete(shellId);
  }

  /** Resolves when the shell exits or after `timeoutMs`. */
  waitForExit(shellId: string, timeoutMs: number): Promise<void> {
    const shell = this.shells.get(shellId);
    if (!shell || !shell.running) return Promise.resolve();
    const sleep = wakeableSleep(timeoutMs);
    const waiters = this.exitWaiters.get(shellId) ?? new Set();
    waiters.add(sleep.wake);
    this.exitWaiters.set(shellId, waiters);
    return sleep.promise.finally(() => waiters.delete(sleep.wake));
  }

  read(shellId: string, offset: number, limit: number): ShellOutputSlice | null {
    const shell = this.shells.get(shellId);
    if (!shell) return null;
    const from = Math.max(offset, shell.firstOffset);
    const all = Buffer.concat(shell.chunks);
    const start = from - shell.firstOffset;
    const slice = all.subarray(start, Math.min(all.length, start + limit));
    return {
      shellId,
      offset: from,
      nextOffset: from + slice.length,
      totalBytes: shell.totalBytes,
      truncatedHead: offset < shell.firstOffset,
      running: shell.running,
      exitCode: shell.exitCode,
      text: slice.toString("utf8"),
    };
  }

  /** The last `limit` bytes. */
  tail(shellId: string, limit: number): ShellOutputSlice | null {
    const shell = this.shells.get(shellId);
    if (!shell) return null;
    return this.read(shellId, Math.max(shell.firstOffset, shell.totalBytes - limit), limit);
  }

  onOutput(listener: (shell: ShellRecord, data: Buffer | null) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}
