import { describe, expect, it } from "vitest";
import { groupDetached, type DetachedProcessEntry } from "./detached-groups.js";

const AGENT = "agent-a";

function entry(pid: number, ppid: number, pgid: number | null = pid): DetachedProcessEntry {
  return { pid, ppid, pgid };
}

describe("groupDetached", () => {
  it("climbs from the coder through a launcher whose environment is withheld", () => {
    // launchd(1) → zsh launch.sh (100, env withheld) → node claude (101, ours) → sleep (102, withheld)
    // and the user's own terminal zsh (200, env withheld) → vim (201, no id): not ours.
    const table = [entry(1, 0), entry(100, 1), entry(101, 100, 100), entry(102, 101, 100)];
    table.push(entry(200, 1), entry(201, 200, 200));
    const groups = groupDetached({
      table,
      values: new Map([[101, AGENT]]),
      hiddenEnv: new Set([100, 102, 200]),
      attached: new Set(),
      agentId: AGENT,
    });
    expect(groups).toEqual([{ root: 100, pgid: 100, pids: [100, 101, 102], carriers: [101] }]);
  });

  it("leaves out processes in a known tree and another agent's processes", () => {
    // daemon(10) → claude provider(11, ours) → tool shell(12, ours) — attached.
    // orphan coder 300 (ours) with a child showing agent-b.
    const table = [entry(10, 1), entry(11, 10), entry(12, 11), entry(300, 1), entry(301, 300, 300)];
    const groups = groupDetached({
      table,
      values: new Map([
        [11, AGENT],
        [12, AGENT],
        [300, AGENT],
        [301, "agent-b"],
      ]),
      hiddenEnv: new Set(),
      attached: new Set([10, 11, 12]),
      agentId: AGENT,
    });
    expect(groups).toEqual([{ root: 300, pgid: 300, pids: [300], carriers: [300] }]);
  });

  it("stops the climb at a parent that shows no id", () => {
    // tmux server (50, readable, no id) → claude (51, ours).
    const groups = groupDetached({
      table: [entry(50, 1), entry(51, 50, 51)],
      values: new Map([[51, AGENT]]),
      hiddenEnv: new Set(),
      attached: new Set(),
      agentId: AGENT,
    });
    expect(groups.map((group) => group.root)).toEqual([51]);
  });

  it("joins orphans to the group of their process group's leader", () => {
    // queue.sh (400, leader of pgid 400) and an orphan coder (410, pgid 400, reparented to 1).
    const groups = groupDetached({
      table: [entry(400, 1, 400), entry(401, 400, 400), entry(410, 1, 400)],
      values: new Map([
        [401, AGENT],
        [410, AGENT],
      ]),
      hiddenEnv: new Set([400]),
      attached: new Set(),
      agentId: AGENT,
    });
    expect(groups).toEqual([{ root: 400, pgid: 400, pids: [400, 401, 410], carriers: [401, 410] }]);
  });

  it("finds nothing when no process shows the agent's id", () => {
    expect(
      groupDetached({
        table: [entry(100, 1), entry(101, 100)],
        values: new Map(),
        hiddenEnv: new Set([100, 101]),
        attached: new Set(),
        agentId: AGENT,
      }),
    ).toEqual([]);
  });
});
