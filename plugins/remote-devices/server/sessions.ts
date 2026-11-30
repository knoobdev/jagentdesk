// Control sessions, the agent lease and owner consent (spec 45.3, docs/remote-devices-protocol.md
// § Control sessions). One agent holds a target at a time; the lease ends after 2 minutes without
// a device tool call. The person in the app has their own session next to it: Take control only
// turns their input on and never blocks the agent (ADR-0074 §1); Pause agent does. "Ask me each
// time" devices answer `device.session.request` after the owner decides; Stop on the device ends
// every session at once.
import { randomBytes } from "node:crypto";
import {
  DEVICE_CONSENT_TIMEOUT_MS,
  DEVICE_LEASE_IDLE_MS,
  type DeviceScope,
} from "@jagentdesk/protocol/remote-devices/wire";
import type { DeviceLink } from "./device-link.js";
import { DEVICE_MESSAGES, DeviceToolError, type DeviceTarget } from "./types.js";

/** Who drives the target: an agent, or the person in the app (live view, Take control). */
export type DeviceActor = { kind: "agent"; agentId: string; agentTitle: string } | { kind: "user" };

export interface DeviceSession {
  sessionId: string;
  target: DeviceTarget;
  actor: DeviceActor;
  scopes: DeviceScope[];
  state: "pending" | "granted" | "ended";
  lastUsedMs: number;
  ready: Promise<void>;
}

interface ConsentWaiter {
  resolve(answer: { granted: boolean; scopes?: DeviceScope[]; reason?: string }): void;
  reject(error: Error): void;
}

export interface SessionDeps {
  link(deviceId: string): DeviceLink | null;
  hostName(): string;
  /** Session started, ended or stopped; for the device list and the audit log. */
  changed(event: SessionEvent): void;
  idleMs?: number;
  consentTimeoutMs?: number;
}

export type SessionEvent =
  | { kind: "granted"; session: DeviceSession }
  | { kind: "refused"; target: DeviceTarget; actor: DeviceActor; reason: string }
  | { kind: "ended"; session: DeviceSession; reason: string }
  | { kind: "stopped"; target: DeviceTarget; reason: "owner_stop" | "paused" };

/** `device.session.response.reason` → what the agent is told. */
const REFUSALS: Record<string, { code: string; message: string }> = {
  declined: { code: "declined", message: DEVICE_MESSAGES.declined },
  timeout: { code: "no_answer", message: DEVICE_MESSAGES.noAnswer },
  paused: { code: "paused", message: DEVICE_MESSAGES.paused },
  not_permitted: { code: "declined", message: "The device owner does not allow this" },
};

function actorLabel(actor: DeviceActor): string {
  return actor.kind === "agent" ? actor.agentTitle : "you";
}

function sameActor(a: DeviceActor, b: DeviceActor): boolean {
  if (a.kind !== b.kind) return false;
  return a.kind === "user" || a.agentId === (b as { agentId: string }).agentId;
}

export class DeviceSessions {
  /** Target key → the agent lease. */
  private readonly leases = new Map<string, DeviceSession>();
  /** Target key → the person's session (live view / Take control). */
  private readonly userSessions = new Map<string, DeviceSession>();
  /** Target keys the person took control of (their input is on; agents keep working). */
  private readonly takenOver = new Set<string>();
  /** Target keys where the person paused agents: every agent call fails with "Paused by the user". */
  private readonly pausedTargets = new Set<string>();
  /** Target key → agent told about the owner's Stop on its next call. */
  private readonly stoppedNotice = new Map<string, string>();
  private readonly consents = new Map<string, ConsentWaiter>();
  private readonly sweep: ReturnType<typeof setInterval>;

  constructor(private readonly deps: SessionDeps) {
    this.sweep = setInterval(() => this.releaseIdle(), 5_000);
    this.sweep.unref?.();
  }

  /** The agent holding `key`, if any (for the device list). */
  holder(key: string): DeviceSession | null {
    return this.leases.get(key) ?? null;
  }

  isTakenOver(key: string): boolean {
    return this.takenOver.has(key);
  }

  isAgentPaused(key: string): boolean {
    return this.pausedTargets.has(key);
  }

  /** Throws "Paused by the user" for an agent while the person paused agents on `key`. */
  assertNotPaused(key: string, actor: DeviceActor): void {
    if (actor.kind === "agent" && this.pausedTargets.has(key))
      throw new DeviceToolError("paused_by_user", DEVICE_MESSAGES.pausedByUser);
  }

  sessionsOf(deviceId: string): DeviceSession[] {
    return [...this.leases.values(), ...this.userSessions.values()].filter(
      (session) => session.target.deviceId === deviceId,
    );
  }

  /**
   * A granted session of `actor` on `target` covering `scopes`, asking the owner when needed.
   * Throws `Device in use by …` (another agent), `Paused by the user`, the owner's refusal, or
   * `Device offline`.
   */
  async acquire(
    target: DeviceTarget,
    actor: DeviceActor,
    scopes: DeviceScope[],
  ): Promise<DeviceSession> {
    if (actor.kind === "agent") {
      const notice = this.stoppedNotice.get(target.key);
      if (notice === actor.agentId) {
        this.stoppedNotice.delete(target.key);
        throw new DeviceToolError("stopped", DEVICE_MESSAGES.stopped);
      }
      this.assertNotPaused(target.key, actor);
    }
    const table = actor.kind === "agent" ? this.leases : this.userSessions;
    const existing = table.get(target.key);
    if (existing && !sameActor(existing.actor, actor))
      throw new DeviceToolError("in_use", `Device in use by ${actorLabel(existing.actor)}`);
    if (existing) {
      await existing.ready;
      if (
        existing.state === "granted" &&
        scopes.every((scope) => existing.scopes.includes(scope))
      ) {
        existing.lastUsedMs = Date.now();
        return existing;
      }
    }
    const wanted = [
      ...new Set([...(existing?.state === "granted" ? existing.scopes : []), ...scopes]),
    ];
    if (existing) this.end(existing, "superseded");
    return this.open(table, target, actor, wanted, scopes);
  }

  touch(session: DeviceSession): void {
    session.lastUsedMs = Date.now();
  }

  /** `device_release` or the person giving control back. */
  release(target: DeviceTarget, actor: DeviceActor): boolean {
    const table = actor.kind === "agent" ? this.leases : this.userSessions;
    const session = table.get(target.key);
    if (!session || !sameActor(session.actor, actor)) return false;
    this.end(session, "released");
    return true;
  }

  /** The person turns their input on. The agent keeps its lease; both drive the device. */
  takeControl(target: DeviceTarget): void {
    this.takenOver.add(target.key);
  }

  giveBack(target: DeviceTarget): void {
    this.takenOver.delete(target.key);
  }

  /** Pause agent: agent calls on `target` fail with "Paused by the user" until resumed. */
  pauseAgents(target: DeviceTarget): void {
    this.pausedTargets.add(target.key);
  }

  resumeAgents(target: DeviceTarget): void {
    this.pausedTargets.delete(target.key);
  }

  /** `device.session.response` from the device. */
  answer(sessionId: string, answer: { granted: boolean; scopes?: DeviceScope[]; reason?: string }) {
    const waiter = this.consents.get(sessionId);
    if (!waiter) return;
    this.consents.delete(sessionId);
    waiter.resolve(answer);
  }

  /** `device.session.stopped`: every matching session ends now; in-flight requests fail. */
  ownerStopped(deviceId: string, sessionId: string | null, reason: "owner_stop" | "paused"): void {
    const error = new DeviceToolError(
      "stopped",
      reason === "paused" ? DEVICE_MESSAGES.paused : DEVICE_MESSAGES.stopped,
    );
    const link = this.deps.link(deviceId);
    const targets = new Map<string, DeviceTarget>();
    for (const table of [this.leases, this.userSessions]) {
      for (const session of table.values()) {
        if (session.target.deviceId !== deviceId) continue;
        if (sessionId !== null && session.sessionId !== sessionId) continue;
        targets.set(session.target.key, session.target);
        if (session.actor.kind === "agent")
          this.stoppedNotice.set(session.target.key, session.actor.agentId);
        session.state = "ended";
        table.delete(session.target.key);
        link?.rejectSession(session.sessionId, error);
        const waiter = this.consents.get(session.sessionId);
        if (waiter) {
          this.consents.delete(session.sessionId);
          waiter.reject(error);
        }
      }
    }
    for (const target of targets.values()) this.deps.changed({ kind: "stopped", target, reason });
  }

  /** The device was removed or the daemon stops: end every session of `deviceId` (or all). */
  endAll(reason: string, deviceId?: string): void {
    for (const table of [this.leases, this.userSessions])
      for (const session of table.values())
        if (!deviceId || session.target.deviceId === deviceId) this.end(session, reason);
  }

  /** A device socket closed: consents waiting on it fail with "Device offline". */
  deviceOffline(deviceId: string): void {
    for (const table of [this.leases, this.userSessions]) {
      for (const session of table.values()) {
        if (session.target.deviceId !== deviceId || session.state !== "pending") continue;
        const waiter = this.consents.get(session.sessionId);
        if (!waiter) continue;
        this.consents.delete(session.sessionId);
        waiter.reject(new DeviceToolError("offline", DEVICE_MESSAGES.offline));
      }
    }
  }

  /** The device lost a session it granted (it restarted): forget it so the next call asks again. */
  forget(session: DeviceSession): void {
    const table = session.actor.kind === "agent" ? this.leases : this.userSessions;
    if (table.get(session.target.key) === session) table.delete(session.target.key);
    session.state = "ended";
  }

  stop(): void {
    clearInterval(this.sweep);
    this.endAll("daemon_stopping");
  }

  private async open(
    table: Map<string, DeviceSession>,
    target: DeviceTarget,
    actor: DeviceActor,
    scopes: DeviceScope[],
    required: DeviceScope[],
  ): Promise<DeviceSession> {
    const link = this.deps.link(target.deviceId);
    if (!link?.isOpen) throw new DeviceToolError("offline", DEVICE_MESSAGES.offline);
    const sessionId = `ses_${randomBytes(9).toString("base64url")}`;
    let settle!: () => void;
    const session: DeviceSession = {
      sessionId,
      target,
      actor,
      scopes,
      state: "pending",
      lastUsedMs: Date.now(),
      ready: new Promise<void>((resolve) => {
        settle = resolve;
      }),
    };
    table.set(target.key, session);
    const timeoutMs = this.deps.consentTimeoutMs ?? DEVICE_CONSENT_TIMEOUT_MS;
    try {
      const answer = await new Promise<{
        granted: boolean;
        scopes?: DeviceScope[];
        reason?: string;
      }>((resolve, reject) => {
        // The device times its dialog out itself; this is the backstop for a silent device.
        const timer = setTimeout(() => {
          this.consents.delete(sessionId);
          resolve({ granted: false, reason: "timeout" });
        }, timeoutMs + 5_000);
        this.consents.set(sessionId, {
          resolve: (value) => {
            clearTimeout(timer);
            resolve(value);
          },
          reject: (error) => {
            clearTimeout(timer);
            reject(error);
          },
        });
        link
          .sendJson({
            type: "device.session.request",
            sessionId,
            ...(target.childId ? { target: target.childId } : {}),
            requester: {
              host: this.deps.hostName(),
              ...(actor.kind === "agent"
                ? { agentId: actor.agentId, agentTitle: actor.agentTitle.slice(0, 200) }
                : {}),
            },
            scopes,
            timeoutMs,
          })
          .catch((error: unknown) => {
            this.consents.delete(sessionId);
            clearTimeout(timer);
            reject(error instanceof Error ? error : new Error(String(error)));
          });
      });
      if (!answer.granted) {
        const reason = answer.reason ?? "declined";
        this.deps.changed({ kind: "refused", target, actor, reason });
        const refusal = REFUSALS[reason] ?? REFUSALS.declined!;
        throw new DeviceToolError(refusal.code, refusal.message);
      }
      session.scopes = answer.scopes ?? scopes;
      const missing = required.filter((scope) => !session.scopes.includes(scope));
      if (missing.length > 0) {
        session.state = "granted";
        this.end(session, "released");
        throw new DeviceToolError(
          "not_permitted",
          `The device owner does not allow ${missing.join(", ")} on this device`,
        );
      }
      session.state = "granted";
      session.lastUsedMs = Date.now();
      this.deps.changed({ kind: "granted", session });
      return session;
    } catch (error) {
      if (table.get(target.key) === session) table.delete(target.key);
      if (session.state !== "granted") session.state = "ended";
      throw error;
    } finally {
      settle();
    }
  }

  private end(session: DeviceSession, reason: string): void {
    const table = session.actor.kind === "agent" ? this.leases : this.userSessions;
    if (table.get(session.target.key) === session) table.delete(session.target.key);
    if (session.state === "ended") return;
    const wasGranted = session.state === "granted";
    session.state = "ended";
    const link = this.deps.link(session.target.deviceId);
    if (link?.isOpen)
      void link
        .sendJson({ type: "device.session.end", sessionId: session.sessionId, reason })
        .catch(() => {});
    if (wasGranted) this.deps.changed({ kind: "ended", session, reason });
  }

  private releaseIdle(): void {
    const idleMs = this.deps.idleMs ?? DEVICE_LEASE_IDLE_MS;
    const now = Date.now();
    for (const session of this.leases.values())
      if (session.state === "granted" && now - session.lastUsedMs >= idleMs)
        this.end(session, "idle");
  }
}
