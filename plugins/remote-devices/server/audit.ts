// Append-only audit log (ADR-0072 §7): `<home>/remote-devices/audit.jsonl`, one line per action.
// Lines carry who, which agent, which device, the action and its outcome, never screenshots, typed
// text, file contents or shell output.
import { appendFileSync, existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { ensurePrivateDirectory } from "../../../packages/server/src/server/plugins/builtin/host-api.js";

export interface AuditEntry {
  ts_ms: number;
  device_id: string;
  /** `agent`, `user` (the person in the app) or `owner` (the person at the device). */
  actor: "agent" | "user" | "owner" | "daemon";
  agent_id?: string;
  action: string;
  ok: boolean;
  /** Short, content-free detail: a path, a button name, an error code. */
  detail?: string;
}

/** Older lines are read back from at most this many trailing bytes. */
const READ_TAIL_BYTES = 4 * 1024 * 1024;

export class AuditLog {
  private readonly file: string;
  private readonly listeners = new Set<(entry: AuditEntry) => void>();

  constructor(home: string) {
    const dir = path.join(home, "remote-devices");
    ensurePrivateDirectory(dir);
    this.file = path.join(dir, "audit.jsonl");
  }

  append(entry: Omit<AuditEntry, "ts_ms"> & { ts_ms?: number }): AuditEntry {
    const line: AuditEntry = { ts_ms: entry.ts_ms ?? Date.now(), ...entry } as AuditEntry;
    if (line.detail && line.detail.length > 300) line.detail = `${line.detail.slice(0, 300)}…`;
    appendFileSync(this.file, `${JSON.stringify(line)}\n`, { mode: 0o600 });
    for (const listener of this.listeners) listener(line);
    return line;
  }

  onAppend(listener: (entry: AuditEntry) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Newest first. */
  read(filter: { deviceId?: string; agentId?: string; limit: number }): AuditEntry[] {
    if (!existsSync(this.file)) return [];
    const size = statSync(this.file).size;
    const text = readFileSync(this.file, "utf8");
    const tail = size > READ_TAIL_BYTES ? text.slice(-READ_TAIL_BYTES) : text;
    const out: AuditEntry[] = [];
    const lines = tail.split("\n");
    for (let i = lines.length - 1; i >= 0 && out.length < filter.limit; i -= 1) {
      const raw = lines[i];
      if (!raw) continue;
      let entry: AuditEntry;
      try {
        entry = JSON.parse(raw) as AuditEntry;
      } catch {
        continue;
      }
      if (
        filter.deviceId &&
        entry.device_id !== filter.deviceId &&
        !entry.device_id.startsWith(`${filter.deviceId}/`)
      )
        continue;
      if (filter.agentId && entry.agent_id !== filter.agentId) continue;
      out.push(entry);
    }
    return out;
  }
}
