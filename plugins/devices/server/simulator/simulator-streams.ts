import type { ChildProcess } from "node:child_process";
import { spawnProcess } from "../../../../packages/server/src/server/plugins/builtin/host-api.js";
import { isPhysicalUdid, type PhysicalDeviceHub } from "../devices/hub.js";
import type { SimSnapshot, SimulatorService } from "./simulator-service.js";

const FLEET_POLL_MS = 2500;

interface FleetSub {
  timer: ReturnType<typeof setInterval>;
  inFlight: boolean;
  /** Ends the hub's attach/detach watch for this subscriber. */
  releaseWatch: () => void;
}

// Simulators plus, when the daemon has the physical-device hub, every adb/usbmux device (spec 27).
export async function fleetSnapshot(
  service: SimulatorService,
  hub: PhysicalDeviceHub | null,
): Promise<SimSnapshot> {
  const simulators = await service.list();
  if (!hub) return simulators;
  const [physical, devices] = await Promise.all([hub.availability(), hub.list().catch(() => [])]);
  return {
    availability: { ...simulators.availability, physical },
    devices: [...simulators.devices, ...devices],
  };
}

// Owns the long-lived children behind SimFleet's realtime streams. One instance per session.
// simctl has no `events`-style firehose (unlike docker), so the fleet snapshot is a lightweight
// poll of `simctl list`; logs are a real streamed child (`simctl spawn <udid> log stream`).
export class SimulatorStreams {
  private readonly fleet = new Map<string, FleetSub>();
  private readonly logs = new Map<string, ChildProcess>();
  /** The last sweep failure reported, so a lasting one (Xcode removed) is reported once. */
  private lastSweepError: string | null = null;

  constructor(
    private readonly service: SimulatorService,
    private readonly hub: PhysicalDeviceHub | null,
    private readonly onSweepError: (error: unknown) => void = () => {},
  ) {}

  /**
   * Pushes the fleet now, so the UI is never empty, then every FLEET_POLL_MS. Resolves after the
   * first push and never rejects: the caller does not await it, and a failed sweep (the device
   * hub's store unreadable, simctl gone) is retried on the next one. A failure is reported when it
   * first happens or changes, not on every sweep.
   */
  async subscribeFleet(
    subscriptionId: string,
    emit: (snapshot: SimSnapshot) => void,
  ): Promise<void> {
    this.unsubscribeFleet(subscriptionId);
    const sub: FleetSub = {
      inFlight: false,
      releaseWatch: this.hub?.watchFleet() ?? (() => {}),
      timer: setInterval(() => void this.sweep(subscriptionId, sub, emit), FLEET_POLL_MS),
    };
    this.fleet.set(subscriptionId, sub);
    await this.sweep(subscriptionId, sub, emit);
  }

  private async sweep(
    subscriptionId: string,
    sub: FleetSub,
    emit: (snapshot: SimSnapshot) => void,
  ): Promise<void> {
    if (sub.inFlight) return;
    sub.inFlight = true;
    try {
      const snapshot = await fleetSnapshot(this.service, this.hub);
      this.lastSweepError = null;
      if (this.fleet.get(subscriptionId) === sub) emit(snapshot);
    } catch (error) {
      const message = String(error);
      if (message !== this.lastSweepError) this.onSweepError(error);
      this.lastSweepError = message;
    } finally {
      sub.inFlight = false;
    }
  }

  unsubscribeFleet(subscriptionId: string): void {
    const sub = this.fleet.get(subscriptionId);
    if (!sub) return;
    clearInterval(sub.timer);
    sub.releaseWatch();
    this.fleet.delete(subscriptionId);
  }

  // Throws (control_disabled, device_not_ready) for a physical device the user has not enabled.
  async subscribeLogs(
    subscriptionId: string,
    udid: string,
    emit: (chunk: string) => void,
  ): Promise<void> {
    this.unsubscribeLogs(subscriptionId);
    let child: ChildProcess;
    if (this.hub && isPhysicalUdid(udid)) {
      child = await this.hub.spawnLogs(udid);
    } else {
      const args = [
        "simctl",
        "spawn",
        udid,
        "log",
        "stream",
        "--style",
        "compact",
        "--level",
        "info",
      ];
      child = spawnProcess("xcrun", args);
    }
    this.logs.set(subscriptionId, child);
    const onData = (d: Buffer) => emit(d.toString("utf8"));
    child.stdout?.on("data", onData);
    child.stderr?.on("data", onData);
    child.on("error", () => {});
  }

  unsubscribeLogs(subscriptionId: string): void {
    const child = this.logs.get(subscriptionId);
    if (!child) return;
    child.kill();
    this.logs.delete(subscriptionId);
  }

  disposeAll(): void {
    for (const id of Array.from(this.fleet.keys())) this.unsubscribeFleet(id);
    for (const id of Array.from(this.logs.keys())) this.unsubscribeLogs(id);
  }
}
