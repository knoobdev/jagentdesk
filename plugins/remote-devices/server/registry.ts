// Paired devices, persisted in `<home>/remote-devices/devices.json` (0600). Removing a record
// revokes the device: its key no longer passes admission (docs/remote-devices-protocol.md).
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import {
  DeviceCapabilitySchema,
  DeviceChildSchema,
  DeviceFileRootSchema,
  DeviceInfoSchema,
  DevicePolicySchema,
  DeviceScreenSchema,
  DeviceStatusSchema,
} from "@jagentdesk/protocol/remote-devices/wire";
import { writePrivateFileAtomicSync } from "../../../packages/server/src/server/plugins/builtin/host-api.js";
import type { DeviceRecord } from "./types.js";

const RecordSchema = z.object({
  deviceId: z.string().min(1),
  publicKey: z.string().min(1),
  info: DeviceInfoSchema,
  pairedAtMs: z.number(),
  lastSeenMs: z.number(),
  policy: DevicePolicySchema,
  capabilities: z.array(DeviceCapabilitySchema),
  fileRoots: z.array(DeviceFileRootSchema),
  screen: DeviceScreenSchema.optional(),
  children: z.array(DeviceChildSchema).optional(),
  status: DeviceStatusSchema.optional(),
  disconnectedByHost: z.boolean().optional(),
});
const FileSchema = z.object({ v: z.literal(1), devices: z.array(RecordSchema) });

/** `lastSeenMs` alone does not rewrite the file more often than this. */
const LAST_SEEN_WRITE_INTERVAL_MS = 60_000;

export class DeviceRegistry {
  private readonly file: string;
  private readonly devices = new Map<string, DeviceRecord>();
  private lastWriteMs = 0;

  constructor(home: string) {
    this.file = path.join(home, "remote-devices", "devices.json");
    if (!existsSync(this.file)) return;
    const parsed = FileSchema.parse(JSON.parse(readFileSync(this.file, "utf8")));
    for (const record of parsed.devices) this.devices.set(record.deviceId, record);
  }

  list(): DeviceRecord[] {
    return [...this.devices.values()].sort((a, b) => a.pairedAtMs - b.pairedAtMs);
  }

  get(deviceId: string): DeviceRecord | null {
    return this.devices.get(deviceId) ?? null;
  }

  getByPublicKey(publicKey: string): DeviceRecord | null {
    for (const record of this.devices.values()) if (record.publicKey === publicKey) return record;
    return null;
  }

  put(record: DeviceRecord): void {
    this.devices.set(record.deviceId, record);
    this.write();
  }

  update(deviceId: string, patch: Partial<Omit<DeviceRecord, "deviceId" | "publicKey">>): void {
    const current = this.devices.get(deviceId);
    if (!current) return;
    const onlySeen = Object.keys(patch).every((key) => key === "lastSeenMs");
    this.devices.set(deviceId, { ...current, ...patch });
    if (onlySeen && Date.now() - this.lastWriteMs < LAST_SEEN_WRITE_INTERVAL_MS) return;
    this.write();
  }

  remove(deviceId: string): boolean {
    const removed = this.devices.delete(deviceId);
    if (removed) this.write();
    return removed;
  }

  private write(): void {
    this.lastWriteMs = Date.now();
    writePrivateFileAtomicSync(
      this.file,
      `${JSON.stringify({ v: 1, devices: this.list() }, null, 2)}\n`,
    );
  }
}
