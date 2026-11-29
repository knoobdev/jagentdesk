/**
 * A process hosting several simulated devices, driven over stdin/stdout JSON lines. Scale tests
 * run devices in their own processes so screen encoding does not share the daemon's event loop,
 * as on real hardware. Run with `node --import tsx fleet.ts <absolute data dir>`.
 *
 * In:  {"cmd":"pair","name","link"} · {"cmd":"touch","name","text"} · {"cmd":"status"} · {"cmd":"quit"}
 * Out: {"event":"code","name","code"} · {"event":"online","name","deviceId"} · {"event":"touched","name"}
 *      {"event":"status","online":{name:boolean}} · {"event":"error","name","message"}
 */
import path from "node:path";
import { createInterface } from "node:readline";
import { SimDeviceAgent } from "./agent.js";

const dataRoot = process.argv[2];
if (!dataRoot || !path.isAbsolute(dataRoot)) throw new Error("Pass an absolute data folder");
const agents = new Map<string, SimDeviceAgent>();

function emit(event: Record<string, unknown>): void {
  process.stdout.write(`${JSON.stringify(event)}\n`);
}

async function handle(command: { cmd: string; name?: string; link?: string; text?: string }) {
  const name = command.name ?? "";
  switch (command.cmd) {
    case "pair": {
      const agent = new SimDeviceAgent({
        dataDir: path.join(dataRoot!, name.replace(/[^A-Za-z0-9_-]/g, "_")),
        name,
        policy: { mode: "unattended" },
        reconnectDelayMs: 500,
      });
      agents.set(name, agent);
      const identity = await agent.pair(command.link!, async (code) => {
        emit({ event: "code", name, code });
        return true;
      });
      await agent.waitOnline();
      emit({ event: "online", name, deviceId: identity.deviceId });
      return;
    }
    case "touch": {
      const screen = agents.get(name)!.screen;
      screen.apply({
        kind: "click",
        x: screen.textArea.x + 5,
        y: screen.textArea.y + 5,
        button: "left",
        count: 1,
      });
      screen.apply({ kind: "type", text: command.text ?? "" });
      emit({ event: "touched", name });
      return;
    }
    case "status":
      emit({
        event: "status",
        online: Object.fromEntries([...agents].map(([key, agent]) => [key, agent.isOnline])),
      });
      return;
    case "quit":
      for (const agent of agents.values()) await agent.stop();
      process.exit(0);
  }
}

createInterface({ input: process.stdin }).on("line", (line) => {
  const command = JSON.parse(line) as { cmd: string; name?: string };
  handle(command).catch((error: unknown) =>
    emit({
      event: "error",
      name: command.name,
      message: error instanceof Error ? error.message : String(error),
    }),
  );
});
