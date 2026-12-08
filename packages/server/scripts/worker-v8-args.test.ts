import { expect, test } from "vitest";
import { memoryPoolArgs } from "./worker-v8-args.js";

test("turns the V8 memory pool off only where V8 knows the flag", () => {
  expect(memoryPoolArgs("14.6.202.31-electron.0")).toEqual(["--no-memory-pool"]);
  expect(memoryPoolArgs("15.0.1")).toEqual(["--no-memory-pool"]);
  // Node 24 and Node 22 reject the flag and would not start the worker.
  expect(memoryPoolArgs("13.6.233.17-node.49")).toEqual([]);
  expect(memoryPoolArgs("12.4.254.21-node.56")).toEqual([]);
  expect(memoryPoolArgs("14.5.1")).toEqual([]);
});
