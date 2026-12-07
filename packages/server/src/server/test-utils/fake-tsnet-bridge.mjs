#!/usr/bin/env node
// A stand-in for go/tsnet-bridge in daemon tests: speaks the bridge's stdout and stdin lines and
// never contacts Tailscale. The backend state comes from the file named by
// FAKE_TSNET_STATE_FILE (default "Running"), re-read every 200 ms, so a test can walk the node
// through its states. LOGOUT answers TSNET_LOGGED_OUT and exits. With FAKE_TSNET_INFO_FILE set it
// writes its pid and the daemon's ingress token there, so a test can tell whether a bridge runs and
// dial the ingress the way the real bridge forwards a tailnet peer.
import { readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";

const stateFile = process.env.FAKE_TSNET_STATE_FILE ?? "";
const RUNNING_FIELDS = {
  nodeName: "workstation",
  stableId: "nFakeStable1",
  dnsName: "workstation.example-tailnet.ts.net",
  tailscaleIps: ["100.64.0.7"],
  tailnetName: "owner@example.test",
  magicDnsEnabled: true,
  loginName: "owner@example.test",
  version: "fake-bridge",
};

function readBackendState() {
  if (!stateFile) return "Running";
  try {
    return readFileSync(stateFile, "utf8").trim() || "Running";
  } catch {
    return "Running";
  }
}

let last = "";
let ready = false;
function report() {
  const backendState = readBackendState();
  const withNode = backendState === "Running" || backendState === "NeedsMachineAuth";
  const line = JSON.stringify(withNode ? { backendState, ...RUNNING_FIELDS } : { backendState });
  if (line !== last) {
    last = line;
    process.stdout.write(`TSNET_STATE ${line}\n`);
  }
  if (backendState === "Running" && !ready) {
    ready = true;
    process.stdout.write(`TSNET_READY ${RUNNING_FIELDS.dnsName}\n`);
  }
}

if (process.env.FAKE_TSNET_INFO_FILE) {
  writeFileSync(
    process.env.FAKE_TSNET_INFO_FILE,
    JSON.stringify({ pid: process.pid, token: process.env.JAGENTDESK_TSNET_INGRESS_TOKEN ?? "" }),
  );
}

report();
const timer = setInterval(report, 200);

createInterface({ input: process.stdin }).on("line", (line) => {
  if (line.trim() === "LOGOUT") {
    clearInterval(timer);
    process.stdout.write("TSNET_LOGGED_OUT\n", () => process.exit(0));
  }
});
// The daemon owns this process: when its stdin closes, the daemon is gone.
process.stdin.on("end", () => process.exit(0));
process.on("SIGTERM", () => process.exit(0));
