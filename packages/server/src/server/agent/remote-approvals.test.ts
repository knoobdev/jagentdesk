import { chmod, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  REMOTE_APPROVALS_FILE,
  RemoteApprovalStore,
  remoteApprovalActions,
  remoteTargetKeyForServer,
} from "./remote-approvals.js";

const PC = { key: "device:pc-1", label: "Office PC" };
const BUILD = { key: "ssh:srv_build", label: "Build box" };

describe("RemoteApprovalStore", () => {
  let home: string;

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), "remote-approvals-"));
  });
  afterEach(async () => {
    await rm(home, { recursive: true, force: true });
  });

  it("asks when there is no file", async () => {
    const store = new RemoteApprovalStore({ home });
    expect(await store.decide(PC.key, ["agent-a"])).toBeNull();
    expect(await store.snapshot()).toEqual({ bypass: false, rules: [] });
  });

  it("a host rule for one machine never covers another", async () => {
    const store = new RemoteApprovalStore({ home });
    await store.grant({ kind: "host" }, PC);
    expect(await store.decide(PC.key, ["any-agent"])).toMatchObject({ kind: "rule" });
    expect(await store.decide(BUILD.key, ["any-agent"])).toBeNull();
    expect(await store.decide("device:pc-10", ["any-agent"])).toBeNull();
  });

  it("a chat rule covers the chat and its descendants only", async () => {
    const store = new RemoteApprovalStore({ home });
    await store.grant({ kind: "chat", agentId: "chat-a" }, PC);
    expect(await store.decide(PC.key, ["chat-a"])).toMatchObject({ kind: "rule" });
    expect(await store.decide(PC.key, ["grandchild", "child", "chat-a"])).toMatchObject({
      kind: "rule",
    });
    expect(await store.decide(PC.key, ["chat-b"])).toBeNull();
    expect(await store.decide(BUILD.key, ["chat-a"])).toBeNull();
  });

  it("treats a corrupt file as no rules, never as bypass", async () => {
    await writeFile(
      join(home, REMOTE_APPROVALS_FILE),
      JSON.stringify({ bypass: true, rules: [{ id: 1 }] }),
    );
    const store = new RemoteApprovalStore({ home });
    expect(await store.decide(PC.key, ["agent-a"])).toBeNull();
    expect(await store.snapshot()).toEqual({ bypass: false, rules: [] });
  });

  it("treats a file that is not JSON as no rules", async () => {
    await writeFile(join(home, REMOTE_APPROVALS_FILE), "{bypass: tru");
    const store = new RemoteApprovalStore({ home });
    expect(await store.decide(PC.key, ["agent-a"])).toBeNull();
  });

  it("keeps rules and bypass across a restart, in a 0600 file without commands", async () => {
    const first = new RemoteApprovalStore({ home, now: () => 1000 });
    const rule = await first.grant({ kind: "chat", agentId: "chat-a" }, PC);
    first.markUsed(rule.id);
    await first.setBypass(true);

    const second = new RemoteApprovalStore({ home });
    expect(await second.snapshot()).toEqual({
      bypass: true,
      rules: [
        {
          id: rule.id,
          scope: { kind: "chat", agentId: "chat-a" },
          target: PC,
          createdAt_ms: 1000,
          lastUsedAt_ms: 1000,
        },
      ],
    });
    const file = join(home, REMOTE_APPROVALS_FILE);
    if (process.platform !== "win32") expect((await stat(file)).mode & 0o777).toBe(0o600);
    const raw = JSON.parse(await readFile(file, "utf8")) as Record<string, unknown>;
    expect(Object.keys(raw).sort()).toEqual(["bypass", "rules"]);
  });

  it("bypass approves every machine", async () => {
    const store = new RemoteApprovalStore({ home });
    await store.setBypass(true);
    expect(await store.decide(BUILD.key, ["agent-a"])).toEqual({ kind: "bypass" });
  });

  it("removing a chat ends only that chat's rules", async () => {
    const store = new RemoteApprovalStore({ home });
    await store.grant({ kind: "chat", agentId: "chat-a" }, PC);
    await store.grant({ kind: "chat", agentId: "chat-b" }, PC);
    await store.grant({ kind: "host" }, BUILD);
    await store.removeChat("chat-a");
    expect(await store.decide(PC.key, ["chat-a"])).toBeNull();
    expect(await store.decide(PC.key, ["chat-b"])).toMatchObject({ kind: "rule" });
    expect(await store.decide(BUILD.key, ["chat-a"])).toMatchObject({ kind: "rule" });
  });

  it("removes a rule at once, and removing an unknown rule succeeds", async () => {
    const store = new RemoteApprovalStore({ home });
    const rule = await store.grant({ kind: "host" }, PC);
    await store.remove(rule.id);
    await store.remove(rule.id);
    expect(await store.decide(PC.key, ["agent-a"])).toBeNull();
  });

  it("keeps one rule per scope and machine", async () => {
    const store = new RemoteApprovalStore({ home });
    const first = await store.grant({ kind: "host" }, PC);
    const again = await store.grant({ kind: "host" }, { ...PC, label: "Renamed PC" });
    expect(again.id).toBe(first.id);
    expect((await store.snapshot()).rules).toHaveLength(1);
    expect((await store.snapshot()).rules[0]!.target.label).toBe("Renamed PC");
  });

  it("refuses targets that are not a device or SSH machine", async () => {
    const store = new RemoteApprovalStore({ home });
    await expect(store.grant({ kind: "host" }, { key: "local", label: "x" })).rejects.toThrow();
    expect(await store.decide("local", ["agent-a"])).toBeNull();
  });

  it("notifies observers with the whole state", async () => {
    const store = new RemoteApprovalStore({ home });
    const seen: boolean[] = [];
    store.observe((state) => seen.push(state.bypass));
    await store.setBypass(true);
    await store.setBypass(true);
    await store.setBypass(false);
    expect(seen).toEqual([true, false]);
  });
});

describe("RemoteApprovalStore when the file cannot be written", () => {
  let home: string;

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), "remote-approvals-ro-"));
  });
  afterEach(async () => {
    await chmod(home, 0o700);
    await rm(home, { recursive: true, force: true });
  });

  /** Every later write fails: the temp file cannot be created in a read-only home. */
  async function breakWrites(): Promise<void> {
    await chmod(home, 0o500);
  }

  it("a grant that failed to save is not active", async () => {
    const store = new RemoteApprovalStore({ home });
    await store.load();
    await breakWrites();
    await expect(store.grant({ kind: "host" }, PC)).rejects.toThrow();
    expect(await store.decide(PC.key, ["agent-a"])).toBeNull();
    expect((await store.snapshot()).rules).toEqual([]);
  });

  it("a bypass that failed to save is not on", async () => {
    const store = new RemoteApprovalStore({ home });
    await store.load();
    await breakWrites();
    await expect(store.setBypass(true)).rejects.toThrow();
    expect(await store.decide(PC.key, ["agent-a"])).toBeNull();
    expect((await store.snapshot()).bypass).toBe(false);
  });

  it("a remove that failed to save leaves the rule listed and in force", async () => {
    const store = new RemoteApprovalStore({ home });
    const rule = await store.grant({ kind: "chat", agentId: "chat-a" }, PC);
    const seen: number[] = [];
    store.observe((state) => seen.push(state.rules.length));
    await breakWrites();
    await expect(store.remove(rule.id)).rejects.toThrow();
    await expect(store.removeChat("chat-a")).rejects.toThrow();
    expect((await store.snapshot()).rules.map((kept) => kept.id)).toEqual([rule.id]);
    expect(await store.decide(PC.key, ["chat-a"])).toMatchObject({ kind: "rule" });
    expect(seen).toEqual([]);
  });

  it("a label refresh that failed to save keeps the old label", async () => {
    const store = new RemoteApprovalStore({ home });
    await store.grant({ kind: "host" }, PC);
    await breakWrites();
    await expect(store.grant({ kind: "host" }, { ...PC, label: "Renamed" })).rejects.toThrow();
    expect((await store.snapshot()).rules[0]!.target.label).toBe(PC.label);
  });
});

describe("RemoteApprovalStore last use", () => {
  let home: string;
  let clock: number;

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), "remote-approvals-used-"));
    clock = 0;
  });
  afterEach(async () => {
    await chmod(home, 0o700);
    await rm(home, { recursive: true, force: true });
  });

  async function savedLastUse(): Promise<number | null> {
    const raw = JSON.parse(await readFile(join(home, REMOTE_APPROVALS_FILE), "utf8")) as {
      rules: { lastUsedAt_ms: number | null }[];
    };
    return raw.rules[0]!.lastUsedAt_ms;
  }

  it("saves a rule's use at most once a minute; the list shows the exact time", async () => {
    const store = new RemoteApprovalStore({ home, now: () => clock });
    const rule = await store.grant({ kind: "host" }, PC);
    let broadcasts = 0;
    store.observe(() => broadcasts++);

    clock = 1_000;
    store.markUsed(rule.id);
    await store.idle();
    expect(await savedLastUse()).toBe(1_000);

    for (const at of [11_000, 31_000, 60_999]) {
      clock = at;
      store.markUsed(rule.id);
    }
    await store.idle();
    expect(await savedLastUse()).toBe(1_000);
    expect((await store.snapshot()).rules[0]!.lastUsedAt_ms).toBe(60_999);
    expect(broadcasts).toBe(1);

    clock = 61_000;
    store.markUsed(rule.id);
    await store.idle();
    expect(await savedLastUse()).toBe(61_000);
    expect(broadcasts).toBe(2);
  });

  it("flush saves the last use kept in memory", async () => {
    const store = new RemoteApprovalStore({ home, now: () => clock });
    const rule = await store.grant({ kind: "host" }, PC);
    clock = 1_000;
    store.markUsed(rule.id);
    await store.idle();
    clock = 20_000;
    store.markUsed(rule.id);
    await store.idle();
    expect(await savedLastUse()).toBe(1_000);
    await store.flush();
    expect(await savedLastUse()).toBe(20_000);
  });

  it("a failed save of a use never throws and keeps the time in memory", async () => {
    const store = new RemoteApprovalStore({ home, now: () => clock });
    const rule = await store.grant({ kind: "host" }, PC);
    await chmod(home, 0o500);
    clock = 5_000;
    expect(store.markUsed(rule.id)).toBeUndefined();
    await store.idle();
    expect((await store.snapshot()).rules[0]!.lastUsedAt_ms).toBe(5_000);
    expect(await savedLastUse()).toBeNull();
  });
});

describe("remote approval keys and actions", () => {
  it("keys an SSH server and a device the same way in every tool", () => {
    expect(remoteTargetKeyForServer("srv_1")).toBe("ssh:srv_1");
    expect(remoteTargetKeyForServer("device:abc")).toBe("device:abc");
  });

  it("offers the four actions of ADR-0096 in order", () => {
    expect(remoteApprovalActions("Office PC").map((action) => [action.id, action.label])).toEqual([
      ["allow_once", "Allow once"],
      ["allow_chat", "Allow in this chat"],
      ["allow_always", "Always allow on Office PC"],
      ["deny", "Deny"],
    ]);
  });
});
