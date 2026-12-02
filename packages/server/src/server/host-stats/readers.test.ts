import { expect, test } from "vitest";
import { reuseFor } from "./readers.js";

test("reuses a reading until it is the given age, sharing a read in flight (spec 47.1)", async () => {
  let nowMs = 0;
  let reads = 0;
  const read = reuseFor(
    10_000,
    async () => {
      reads += 1;
      return reads;
    },
    () => nowMs,
  );

  expect(await Promise.all([read(), read()])).toEqual([1, 1]);
  nowMs = 9_999;
  expect(await read()).toBe(1);
  nowMs = 10_000;
  expect(await read()).toBe(2);
  expect(reads).toBe(2);
});

test("does not keep a failed reading", async () => {
  let fail = true;
  const read = reuseFor(10_000, async () => {
    if (fail) throw new Error("vm_stat failed");
    return "ok";
  });
  await expect(read()).rejects.toThrow("vm_stat failed");
  fail = false;
  expect(await read()).toBe("ok");
});
