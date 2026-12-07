import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { createTestLogger } from "../../../../../test-utils/test-logger.js";
import { isolateJAgentDeskHome } from "../../../../../test-utils/isolated-jagentdesk-home.js";
import { V2Harness } from "../test-utils/v2-harness.js";
import { startV2HttpServer } from "../test-utils/v2-http-server.js";
import { exitListeners, V2Runtime } from "./runtime.js";

isolateJAgentDeskHome();

function closedSessionsStillReachable(reopen: number): number {
  const fixture = fileURLToPath(
    new URL("../test-utils/v2-closed-session-retention.ts", import.meta.url),
  );
  const output = execFileSync(
    process.execPath,
    ["--expose-gc", "--import", "tsx", fixture, String(reopen)],
    { encoding: "utf8" },
  );
  return Number(output);
}

// The daemon heap grew by a whole OpenCode session, history included, on every idle collection
// and reopen, and fell back only when the shared server stopped.
test("a closed session is not kept alive by the shared server it ran on", () => {
  expect(closedSessionsStillReachable(4)).toBe(0);
}, 60_000);

test("an exit listener runs once on exit, and not at all once it unsubscribes", async () => {
  let exit!: (error: Error) => void;
  const onExit = exitListeners(
    new Promise<Error>((resolve) => {
      exit = resolve;
    }),
  );
  const heard: string[] = [];
  onExit(() => heard.push("kept"));
  const unsubscribe = onExit(() => heard.push("removed"));
  unsubscribe();
  exit(new Error("server exited"));
  await expect.poll(() => heard).toEqual(["kept"]);
  onExit((error) => heard.push(`late: ${error.message}`));
  await expect.poll(() => heard).toEqual(["kept", "late: server exited"]);
});

test("releasing a lease drops the exit listeners registered through it", async () => {
  const harness = new V2Harness();
  const server = await startV2HttpServer(harness);
  const runtime = new V2Runtime({
    logger: createTestLogger(),
    selection: { kind: "explicit", server: { url: server.url } },
  });
  try {
    const kept = await runtime.acquire();
    const released = await runtime.acquire();
    const heard: string[] = [];
    kept.onExit(() => heard.push("kept"));
    released.onExit(() => heard.push("released"));
    await released.release();
    await server.close();
    // A refused connection is how JAgentDesk learns that a server it does not own has exited.
    await expect(kept.client.session.active()).rejects.toThrow();
    await expect.poll(() => heard).toEqual(["kept"]);
    await kept.release();
  } finally {
    await runtime.shutdown();
  }
});
