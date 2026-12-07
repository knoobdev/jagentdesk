import pino from "pino";
import { OpenCodeV2AgentClient } from "../v2/agent.js";
import { V2Runtime } from "../v2/runtime.js";
import { V2Harness } from "./v2-harness.js";
import { startV2HttpServer } from "./v2-http-server.js";

// Opens and closes one OpenCode session several times on one shared server, the way idle
// collection and the next read do, and prints how many closed sessions are still reachable.
const reopen = Number(process.argv[2]);
if (!global.gc) throw new Error("Run with --expose-gc");

const harness = new V2Harness();
const server = await startV2HttpServer(harness);
const logger = pino({ level: "silent" });
const runtime = new V2Runtime({
  logger,
  selection: { kind: "explicit", server: { url: server.url } },
});
const client = new OpenCodeV2AgentClient({ logger, runtime });
// Its own frame, so no suspended caller still holds the last session in a register.
async function openAndClose(): Promise<WeakRef<object>> {
  const session = await client.resumeSession(
    { provider: "opencode", sessionId: harness.info.id, nativeHandle: harness.info.id },
    { cwd: harness.info.location.directory },
  );
  const ref = new WeakRef(session);
  await session.close();
  return ref;
}

const closed: Array<WeakRef<object>> = [];
try {
  for (let index = 0; index < reopen; index++) closed.push(await openAndClose());
  if (server.unserved.length) throw new Error(`Unserved: ${server.unserved.join(", ")}`);
  // The last close returns before its event stream request has torn down; that request holds
  // the session until the server sees the connection close.
  while (server.eventStreams() > 0) await new Promise((resolve) => setTimeout(resolve, 5));
  // Collect from a timer callback: a WeakRef keeps its target until the job that created it ends,
  // and this suspended frame must not be what keeps the last session alive.
  const reachable = await new Promise<number>((resolve) =>
    setTimeout(() => {
      global.gc?.();
      global.gc?.();
      resolve(closed.filter((ref) => ref.deref() !== undefined).length);
    }, 0),
  );
  process.stdout.write(String(reachable));
} finally {
  await runtime.shutdown();
  await server.close();
}
