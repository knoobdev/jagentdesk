import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { RemoteJob } from "@jagentdesk/protocol/remote-exec/rpc-schemas";
import { DeviceJobs } from "./jobs.js";
import type { RemoteDevicesService } from "./service.js";
import type { DeviceActor } from "./sessions.js";
import { ShellTable } from "./shells.js";

const AGENT: DeviceActor = { kind: "agent", agentId: "agent-1", agentTitle: "Build agent" };

function job(id: string, status: RemoteJob["status"], extra: Partial<RemoteJob> = {}): RemoteJob {
  return {
    id,
    serverId: "device:dev_mac",
    serverLabel: "Build Mac (sim)",
    workspacePath: "/repo",
    workspaceKey: "wsk_0123456789ab",
    snapshotId: null,
    command: "npm test",
    status,
    exitCode: null,
    error: null,
    agentId: "agent-1",
    sync: null,
    outputBytes: 0,
    outputTruncated: false,
    createdAtMs: Date.now() - 60_000,
    startedAtMs: status === "running" ? Date.now() - 50_000 : null,
    finishedAtMs: null,
    timeoutMs: 3_600_000,
    ...extra,
  };
}

/** The engine surface DeviceJobs uses; the shell mirror is the real ShellTable. */
function fakeService(onSync: (actor: DeviceActor, shellId: string) => void) {
  const shells = new ShellTable();
  const service = {
    shells,
    list: () => [],
    get: () => null,
    syncShell: async (actor: DeviceActor, shellId: string) => {
      onSync(actor, shellId);
      shells.append(shellId, 0, Buffer.from("tests passed\n"));
      shells.exited(shellId, 0, null);
    },
    shellOutput: async (shellId: string, offset: number | undefined, limit: number) =>
      offset === undefined ? shells.tail(shellId, limit)! : shells.read(shellId, offset, limit)!,
  };
  return service as unknown as RemoteDevicesService & { shells: ShellTable };
}

let home: string;

beforeEach(async () => {
  home = await mkdtemp(path.join(tmpdir(), "jad-device-jobs-"));
  await mkdir(path.join(home, "remote-devices"), { recursive: true });
});

afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

async function writeJobs(entries: unknown[]) {
  await writeFile(
    path.join(home, "remote-devices", "jobs.json"),
    JSON.stringify({ v: 1, jobs: entries }),
  );
}

describe("device jobs after a daemon restart (spec 45.3)", () => {
  it("lists persisted jobs, fails an interrupted upload and finishes a running job", async () => {
    await writeJobs([
      {
        job: job("djb_running00001", "running"),
        deviceKey: "dev_mac",
        actor: AGENT,
        shellId: "sh_running",
      },
      {
        job: job("djb_syncing00001", "syncing", { createdAtMs: Date.now() - 120_000 }),
        deviceKey: "dev_mac",
        actor: AGENT,
        shellId: null,
      },
    ]);
    const synced: { actor: DeviceActor; shellId: string }[] = [];
    const jobs = new DeviceJobs(
      fakeService((actor, shellId) => synced.push({ actor, shellId })),
      home,
    );

    expect(jobs.owns("djb_running00001")).toBe(true);
    expect(jobs.get("djb_syncing00001")).toMatchObject({
      status: "failed",
      error: { code: "daemon_restarted" },
    });
    expect(jobs.get("djb_running00001")?.status).toBe("running");

    const result = await jobs.wait("djb_running00001", 1_000);
    expect(synced).toEqual([{ actor: AGENT, shellId: "sh_running" }]);
    expect(result.job).toMatchObject({ status: "succeeded", exitCode: 0 });
    expect(result.output).toBe("tests passed\n");

    const stored = JSON.parse(
      await readFile(path.join(home, "remote-devices", "jobs.json"), "utf8"),
    ) as { jobs: { job: RemoteJob }[] };
    expect(stored.jobs.map((entry) => [entry.job.id, entry.job.status])).toEqual([
      ["djb_running00001", "succeeded"],
      ["djb_syncing00001", "failed"],
    ]);
  });
});
