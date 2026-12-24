import type { HostAdd, HostSummary } from "@jagentdesk/protocol/hosts";
import type { SessionOutboundMessage } from "@jagentdesk/protocol/messages";
import { afterEach, describe, expect, it, vi } from "vitest";
import { linkHost, type HostLinkManagerClient, type HostLinkTargetClient } from "./link-host";

const PK = "pk-b";
const LINK = "jagentdesk://pair?offer=b";
const SUMMARY: HostSummary = {
  registrationId: "hst_1",
  serverId: "srv_b",
  label: "PC",
  source: { id: "src", key: "key" },
  metadata: {},
  enabled: true,
  status: "connected",
  targetDescription: "127.0.0.1:7001",
  lastOnlineAt: null,
  nextRetryAt: null,
  error: null,
};

function rpcError(code: string, message: string) {
  return Object.assign(new Error(`${message} code=${code}`), { code, userMessage: message });
}

type SasChange = Extract<SessionOutboundMessage, { type: "pairing.sas.changed" }>["payload"];

/** Host B: answers begin with an offer and reports `pairing.sas.changed` when A says hello. */
class FakeTarget implements HostLinkTargetClient {
  readonly calls: string[] = [];
  private listeners = new Set<(message: SessionOutboundMessage) => void>();
  beginError: Error | null = null;
  beginPending = false;
  private releaseBegin: (() => void) | null = null;
  expiresAt = Date.now() + 120_000;
  get listenerCount() {
    return this.listeners.size;
  }
  subscribeRawMessages(handler: (message: SessionOutboundMessage) => void) {
    this.listeners.add(handler);
    return () => this.listeners.delete(handler);
  }
  async beginSasPairing(options: { purpose?: string }) {
    this.calls.push(`begin:${options.purpose}`);
    if (this.beginPending) await new Promise<void>((resolve) => (this.releaseBegin = resolve));
    if (this.beginError) throw this.beginError;
    return { link: LINK, pk: PK, expiresAt: this.expiresAt };
  }
  finishBegin() {
    this.releaseBegin?.();
  }
  async confirmSasPairing(pk: string, accepted: boolean) {
    this.calls.push(`confirm:${pk}:${accepted}`);
    return {};
  }
  emit(change: Partial<SasChange> & Pick<SasChange, "state">) {
    const payload = { pk: PK, ...change } as SasChange;
    for (const listener of this.listeners) listener({ type: "pairing.sas.changed", payload });
  }
}

/** Host A: its begin makes B report the comparing state, as the real pair_hello does. */
class FakeManager implements HostLinkManagerClient {
  readonly calls: string[] = [];
  readonly inputs: HostAdd[] = [];
  code = "123456";
  /** What B reports when A's hello reaches it; `null` sends nothing. */
  targetSees: Partial<SasChange> | null = { state: "comparing", kind: "daemon", code: "123456" };
  beginError: Error | null = null;
  confirmError: Error | null = null;
  beginPending = false;
  private releaseBegin: (() => void) | null = null;
  constructor(private readonly target: FakeTarget) {}
  async beginHostPairing(input: HostAdd) {
    this.calls.push("begin");
    this.inputs.push(input);
    if (this.beginError) throw this.beginError;
    // B sees the hello before A's response comes back.
    if (this.targetSees)
      this.target.emit({ ...this.targetSees, state: this.targetSees.state ?? "comparing" });
    if (this.beginPending) await new Promise<void>((resolve) => (this.releaseBegin = resolve));
    return { transactionId: "tx_1", code: this.code, expiresAt: Date.now() + 120_000 };
  }
  finishBegin() {
    this.releaseBegin?.();
  }
  async confirmHostPairing(transactionId: string, accepted: boolean) {
    this.calls.push(`confirm:${transactionId}:${accepted}`);
    if (!accepted) throw rpcError("host_error", "Host operation failed. Check the connection.");
    if (this.confirmError) throw this.confirmError;
    return SUMMARY;
  }
}

function setup() {
  const target = new FakeTarget();
  const manager = new FakeManager(target);
  return { target, manager };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("linkHost", () => {
  it("confirms B then A when the codes are equal", async () => {
    const { target, manager } = setup();
    const result = await linkHost({ manager, target, label: "PC" });
    expect(result).toEqual({ kind: "linked", host: SUMMARY });
    expect(target.calls).toEqual(["begin:host-link", `confirm:${PK}:true`]);
    expect(manager.calls).toEqual(["begin", "confirm:tx_1:true"]);
    expect(manager.inputs).toEqual([{ connection: LINK, label: "PC" }]);
    expect(target.listenerCount).toBe(0);
  });

  it("cancels both attempts when the codes differ", async () => {
    const { target, manager } = setup();
    manager.code = "654321";
    const result = await linkHost({ manager, target, label: "PC" });
    expect(result).toEqual({ kind: "mismatch" });
    expect(target.calls).toEqual(["begin:host-link", `confirm:${PK}:false`]);
    expect(manager.calls).toEqual(["begin", "confirm:tx_1:false"]);
  });

  it("cancels both attempts when something other than a daemon answered B", async () => {
    const { target, manager } = setup();
    manager.targetSees = { state: "comparing", kind: "mobile", code: "123456" };
    const result = await linkHost({ manager, target, label: "PC" });
    expect(result).toEqual({ kind: "mismatch" });
    expect(target.calls).toEqual(["begin:host-link", `confirm:${PK}:false`]);
    expect(manager.calls).toEqual(["begin", "confirm:tx_1:false"]);
  });

  it("ignores events of another attempt on B", async () => {
    const { target, manager } = setup();
    manager.beginPending = true;
    const pending = linkHost({ manager, target, label: "PC" });
    await vi.waitFor(() => expect(manager.calls).toEqual(["begin"]));
    target.emit({ pk: "other", state: "cancelled", reason: "expired" });
    manager.finishBegin();
    expect(await pending).toEqual({ kind: "linked", host: SUMMARY });
  });

  it("reports expiry when B's attempt is cancelled and cancels A", async () => {
    const { target, manager } = setup();
    manager.targetSees = { state: "cancelled", reason: "replaced" };
    const result = await linkHost({ manager, target, label: "PC" });
    expect(result).toEqual({ kind: "expired" });
    // B already ended its attempt; only A's transaction is left to cancel.
    expect(target.calls).toEqual(["begin:host-link"]);
    expect(manager.calls).toEqual(["begin", "confirm:tx_1:false"]);
  });

  it("reports expiry when B's attempt runs out before B compares", async () => {
    vi.useFakeTimers();
    const { target, manager } = setup();
    target.expiresAt = Date.now() + 5_000;
    manager.targetSees = null;
    const pending = linkHost({ manager, target, label: "PC" });
    await vi.advanceTimersByTimeAsync(5_001);
    expect(await pending).toEqual({ kind: "expired" });
    expect(target.calls).toEqual(["begin:host-link", `confirm:${PK}:false`]);
    expect(manager.calls).toEqual(["begin", "confirm:tx_1:false"]);
  });

  it("reports that A cannot reach B and cancels B", async () => {
    const { target, manager } = setup();
    manager.beginError = rpcError("host_error", "Host operation failed. Check the connection.");
    const result = await linkHost({ manager, target, label: "PC" });
    expect(result).toEqual({ kind: "unreachable" });
    expect(target.calls).toEqual(["begin:host-link", `confirm:${PK}:false`]);
    expect(manager.calls).toEqual(["begin"]);
  });

  it("cancels both attempts when the page is left mid-way", async () => {
    const { target, manager } = setup();
    manager.beginPending = true;
    const controller = new AbortController();
    const pending = linkHost({ manager, target, label: "PC", signal: controller.signal });
    await vi.waitFor(() => expect(manager.calls).toEqual(["begin"]));
    controller.abort();
    // A's begin answers after the abort: its transaction must still be cancelled.
    manager.finishBegin();
    expect(await pending).toEqual({ kind: "cancelled" });
    expect(target.calls).toEqual(["begin:host-link", `confirm:${PK}:false`]);
    await vi.waitFor(() => expect(manager.calls).toEqual(["begin", "confirm:tx_1:false"]));
  });

  it("cancels B's attempt when the page is left while B is still answering", async () => {
    const { target, manager } = setup();
    target.beginPending = true;
    const controller = new AbortController();
    const pending = linkHost({ manager, target, label: "PC", signal: controller.signal });
    await vi.waitFor(() => expect(target.calls).toEqual(["begin:host-link"]));
    controller.abort();
    expect(await pending).toEqual({ kind: "cancelled" });
    // B's begin answers after the abort: the attempt it opened must still be cancelled.
    target.finishBegin();
    await vi.waitFor(() =>
      expect(target.calls).toEqual(["begin:host-link", `confirm:${PK}:false`]),
    );
    expect(manager.calls).toEqual([]);
  });

  it("reports that this device cannot pair devices on B", async () => {
    const { target, manager } = setup();
    target.beginError = rpcError(
      "pairing_failed",
      "Pairing requires local access.manage authority",
    );
    const result = await linkHost({ manager, target, label: "PC" });
    expect(result).toEqual({ kind: "forbidden" });
    expect(target.calls).toEqual(["begin:host-link"]);
    expect(manager.calls).toEqual([]);
  });

  it.each(["access_denied", "permission_denied"])(
    "maps %s on B to the same outcome",
    async (code) => {
      const { target, manager } = setup();
      target.beginError = rpcError(code, "Session is not authorized for pairing.sas.begin.request");
      expect(await linkHost({ manager, target, label: "PC" })).toEqual({ kind: "forbidden" });
    },
  );

  it("passes other errors through with the daemon's message", async () => {
    const { target, manager } = setup();
    manager.beginError = rpcError("resource_limit", "Saved host limit is 32");
    expect(await linkHost({ manager, target, label: "PC" })).toEqual({
      kind: "failed",
      message: "Saved host limit is 32",
    });
    expect(target.calls).toEqual(["begin:host-link", `confirm:${PK}:false`]);
  });

  it("cancels B when A's confirmation fails", async () => {
    const { target, manager } = setup();
    manager.confirmError = rpcError("pairing_expired", "Pairing expired");
    const result = await linkHost({ manager, target, label: "PC" });
    expect(result).toEqual({ kind: "expired" });
    expect(target.calls).toEqual(["begin:host-link", `confirm:${PK}:true`, `confirm:${PK}:false`]);
    expect(manager.calls).toEqual(["begin", "confirm:tx_1:true"]);
  });

  it("does nothing when the signal is already aborted", async () => {
    const { target, manager } = setup();
    const controller = new AbortController();
    controller.abort();
    expect(await linkHost({ manager, target, label: "PC", signal: controller.signal })).toEqual({
      kind: "cancelled",
    });
    expect(target.calls).toEqual([]);
    expect(manager.calls).toEqual([]);
  });
});
