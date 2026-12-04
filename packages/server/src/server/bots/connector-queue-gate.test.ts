import { expect, test } from "vitest";
import { CONNECTOR_REPLY_SWEEP_MS, ConnectorQueueGate } from "./connector-queue-gate.js";

function gateAt(start: number) {
  const clock = { now: start };
  return { clock, gate: new ConnectorQueueGate(() => clock.now) };
}

test("an idle connector reads its event queue once, then only after something is queued", () => {
  const { gate } = gateAt(0);
  expect(gate.takeEvents()).toBe(true);
  expect(gate.takeEvents()).toBe(false);
  gate.eventQueued();
  expect(gate.takeEvents()).toBe(true);
  expect(gate.takeEvents()).toBe(false);
});

test("a row skipped because its bot is busy is read again on the next tick", () => {
  const { gate } = gateAt(0);
  gate.takeEvents();
  gate.eventSkipped();
  expect(gate.takeEvents()).toBe(true);
});

test("replies are flushed when queued and at the earliest retry, never in between", () => {
  const { clock, gate } = gateAt(1_000);
  expect(gate.repliesDue()).toBe(true);
  gate.repliesFlushed(null);
  clock.now += 60_000;
  expect(gate.repliesDue()).toBe(false);
  gate.replyQueued();
  expect(gate.repliesDue()).toBe(true);
  gate.repliesFlushed(clock.now + 30_000);
  clock.now += 29_999;
  expect(gate.repliesDue()).toBe(false);
  clock.now += 1;
  expect(gate.repliesDue()).toBe(true);
});

test("expired replies are swept on the first tick and then once a minute", () => {
  const { clock, gate } = gateAt(5_000);
  expect(gate.sweepDue()).toBe(true);
  clock.now += CONNECTOR_REPLY_SWEEP_MS - 1;
  expect(gate.sweepDue()).toBe(false);
  clock.now += 1;
  expect(gate.sweepDue()).toBe(true);
});

test("a restart looks at both queues again", () => {
  const { gate } = gateAt(0);
  gate.takeEvents();
  gate.repliesFlushed(null);
  gate.reset();
  expect(gate.takeEvents()).toBe(true);
  expect(gate.repliesDue()).toBe(true);
});
