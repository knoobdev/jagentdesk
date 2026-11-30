import { EventEmitter } from "node:events";
import pino from "pino";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DeviceLink } from "./device-link.js";

// Input requests run in the device's input queue, which answers in arrival order: once a later
// one is answered, an earlier one still waiting lost its answer and fails at once instead of
// holding the person's input for the 30 s timeout.

class FakeSocket extends EventEmitter {
  readyState = 1;
  bufferedAmount = 0;
  readonly sent: Array<{ type: string; requestId: string }> = [];
  send(data: string | Uint8Array | ArrayBuffer): void {
    this.sent.push(JSON.parse(String(data)) as { type: string; requestId: string });
  }
  close(): void {}
  terminate(): void {}
  answer(requestId: string, error: { code: string; message: string } | null = null): void {
    this.emit(
      "message",
      JSON.stringify({
        type: "device.input.response",
        payload: { requestId, error },
      }),
    );
  }
}

function move(x: number) {
  return {
    type: "device.input.request" as const,
    sessionId: "ses_1",
    action: { kind: "move" as const, x, y: 1 },
  };
}

let link: DeviceLink | null = null;

afterEach(() => {
  link?.close(1000, "test");
  link = null;
  vi.useRealTimers();
});

describe("DeviceLink ordered requests", () => {
  it("fails an ordered request at once when a later one is answered", async () => {
    const socket = new FakeSocket();
    link = new DeviceLink(socket as never, "dev_test", pino({ level: "silent" }));
    const written: string[] = [];
    const first = link.request(move(1), 30_000, {
      ordered: true,
      onWritten: () => written.push("first"),
    });
    const second = link.request(move(2), 30_000, {
      ordered: true,
      onWritten: () => written.push("second"),
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(written).toEqual(["first", "second"]);
    const [lost, answered] = socket.sent;
    socket.answer(answered!.requestId);
    await expect(second).resolves.toMatchObject({ payload: { requestId: answered!.requestId } });
    await expect(first).rejects.toMatchObject({ code: "timeout" });
    // Its late answer, if it ever comes, is ignored.
    socket.answer(lost!.requestId);
  });

  it("keeps waiting when the later answer is an error or the request is not ordered", async () => {
    vi.useFakeTimers();
    const socket = new FakeSocket();
    link = new DeviceLink(socket as never, "dev_test", pino({ level: "silent" }));
    const plain = link.request(move(1), 5_000);
    const ordered = link.request(move(2), 5_000, { ordered: true });
    const denied = link.request(move(3), 5_000, { ordered: true });
    await vi.advanceTimersByTimeAsync(0);
    const [plainSent, orderedSent, deniedSent] = socket.sent;
    // A refusal comes from the device's read loop, ahead of its input queue: proves nothing.
    socket.answer(deniedSent!.requestId, { code: "no_session", message: "no session" });
    await expect(denied).rejects.toMatchObject({ code: "no_session" });
    let settled = false;
    void ordered.then(
      () => (settled = true),
      () => (settled = true),
    );
    await vi.advanceTimersByTimeAsync(100);
    expect(settled).toBe(false);
    socket.answer(orderedSent!.requestId);
    await expect(ordered).resolves.toBeDefined();
    // An unordered request is not failed by an ordered answer.
    const timedOut = expect(plain).rejects.toMatchObject({ code: "timeout" });
    await vi.advanceTimersByTimeAsync(5_000);
    await timedOut;
    expect(plainSent!.requestId).toBeDefined();
  });
});
