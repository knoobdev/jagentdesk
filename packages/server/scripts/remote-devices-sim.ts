/**
 * Runs simulated device agents (src/server/remote-devices/sim) against a daemon through its relay.
 *
 *   npx tsx scripts/remote-devices-sim.ts --dir /abs/sims --link 'jagentdesk://device-pair#…'
 *   npx tsx scripts/remote-devices-sim.ts --dir /abs/sims --code ABCD-EFGH --relay 127.0.0.1:8973 --no-tls
 *   npx tsx scripts/remote-devices-sim.ts --dir /abs/sims            # reconnect devices paired before
 *
 * Each device keeps its identity in `<dir>/<name>/identity.json`. Pairing prints the 6 digits to
 * compare with the app; approve there. `--ask` makes the owner answer consent from this terminal
 * (y/n); without it devices run "Allow unattended". `--count N` pairs N devices, one offer each
 * (the app must create a new offer per device). `--video` announces an H.264 encoder (needs ffmpeg
 * with libopenh264), `--animate` keeps the screen changing, `--clipboard` lets the owner share the
 * clipboard (ADR-0076), `--state-file /abs/state.json` writes each screen's editor text, selection,
 * clipboard, status line and pointer twice a second.
 */
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { SimDeviceAgent, resolveSetupCode } from "../src/server/remote-devices/sim/agent.js";

function option(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

const dir = option("dir");
if (!dir || !path.isAbsolute(dir)) throw new Error("--dir must be an absolute folder");
mkdirSync(dir, { recursive: true });
const ask = process.argv.includes("--ask");
const prompt = createInterface({ input: process.stdin, output: process.stdout });

function agentFor(name: string): SimDeviceAgent {
  return new SimDeviceAgent({
    dataDir: path.join(dir!, name),
    name,
    formFactor: process.argv.includes("--phone") ? "phone" : "desktop",
    policy: {
      mode: ask ? "ask" : "unattended",
      ...(process.argv.includes("--clipboard") ? { allowClipboard: true } : {}),
    },
    video: process.argv.includes("--video"),
    animate: process.argv.includes("--animate"),
    consent: async (request) => {
      const who = request.requester.agentTitle ?? "the person in the app";
      const answer = await prompt.question(
        `[${name}] ${request.requester.host} / ${who} asks for ${request.scopes.join(", ")}. Allow? (y/n) `,
      );
      return { granted: answer.trim().toLowerCase().startsWith("y") };
    },
    log: (line) => console.log(line),
  });
}

async function main(): Promise<void> {
  const agents: SimDeviceAgent[] = [];
  const link = option("link");
  const code = option("code");
  if (link || code) {
    const count = Number(option("count") ?? 1);
    const relay = { endpoint: option("relay") ?? "", useTls: !process.argv.includes("--no-tls") };
    for (let i = 0; i < count; i++) {
      const name = `${option("name") ?? "Sim device"}${count > 1 ? ` ${i + 1}` : ""}`;
      const offerLink =
        link && i === 0
          ? link
          : await resolveSetupCode(
              relay,
              code ?? (await prompt.question("Setup code for the next device: ")),
            );
      const agent = agentFor(name);
      await agent.pair(offerLink, async (sas) => {
        console.log(`[${name}] compare this code with the app: ${sas}`);
        return true;
      });
      await agent.waitOnline();
      agents.push(agent);
    }
  } else {
    for (const name of readdirSync(dir!)) {
      if (!existsSync(path.join(dir!, name, "identity.json"))) continue;
      const agent = agentFor(name);
      agent.start();
      agents.push(agent);
    }
    if (agents.length === 0) throw new Error("No paired devices in --dir; pass --link or --code");
  }
  // `--state-file /abs/file.json`: the simulated screens' editor text, selection, clipboard, status
  // line and pointer, twice a second (for UI tests that check what reached the device).
  const stateFile = option("state-file");
  if (stateFile && path.isAbsolute(stateFile))
    setInterval(() => {
      const state = agents.map((agent) => ({
        text: agent.screen.text,
        selection: agent.screen.selectedText,
        clipboard: agent.screen.clipboard,
        status: agent.screen.status,
        pointer: agent.screen.pointer,
      }));
      writeFileSync(stateFile, JSON.stringify(state, null, 1));
    }, 500).unref();
  console.log(
    `${agents.length} simulated device(s) running. Type "stop" to press Stop on all, Ctrl+C to quit.`,
  );
  prompt.on("line", (line) => {
    if (line.trim() === "stop") for (const agent of agents) agent.ownerStop();
  });
  const quit = async () => {
    for (const agent of agents) await agent.stop();
    process.exit(0);
  };
  process.on("SIGINT", () => void quit());
  process.on("SIGTERM", () => void quit());
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
