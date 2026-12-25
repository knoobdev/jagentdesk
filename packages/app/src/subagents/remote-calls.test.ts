import { beforeAll, describe, expect, it } from "vitest";
import type { RemoteAgentCall } from "@jagentdesk/protocol/hosts";
import { i18n } from "@/i18n/i18next";
import type { JAgentDeskSubagentRow } from "./select";
import {
  decideRemoteCallOpen,
  remoteCallBadgeVariant,
  remoteCallStatusBucket,
  remoteCallStatusLabel,
  selectRemoteCallRows,
  type RemoteCallRow,
  type RemoteCallStatus,
} from "./remote-calls";
import { buildSubagentPillPresentation } from "./track-presentation";

function call(input: Partial<RemoteAgentCall> & Pick<RemoteAgentCall, "agentId">): RemoteAgentCall {
  return {
    serverId: "srv_b",
    hostLabel: "build",
    title: `Agent ${input.agentId}`,
    kind: "prompt",
    status: "running",
    calledAt_ms: 1_000,
    updatedAt_ms: 1_000,
    ...input,
  };
}

function child(serverId: string, agentId: string): JAgentDeskSubagentRow {
  return {
    kind: "jagentdesk",
    address: { serverId, agentId },
    id: agentId,
    provider: "codex",
    title: "Child",
    description: null,
    subtitle: null,
    status: "idle",
    requiresAttention: false,
    needsPermission: false,
    createdAt: new Date(0),
    lastActivityAt: new Date(0),
  };
}

beforeAll(async () => {
  if (!i18n.isInitialized) await i18n.init();
  await i18n.changeLanguage("en");
});

describe("selectRemoteCallRows", () => {
  it("does not repeat a target that already has a Subagents row on the same host", () => {
    const rows = selectRemoteCallRows(
      [call({ agentId: "child" }), call({ agentId: "child", serverId: "srv_c" })],
      [child("srv_b", "child")],
    );
    expect(rows.map((row) => row.key)).toEqual(["srv_c:child"]);
  });

  it("keeps a target whose id matches a child on another host only", () => {
    const rows = selectRemoteCallRows([call({ agentId: "a" })], [child("srv_a", "a")]);
    expect(rows.map((row) => row.key)).toEqual(["srv_b:a"]);
  });

  it("lists what wants the user first, then settled calls, each in call order", () => {
    const rows = selectRemoteCallRows(
      [
        call({ agentId: "done", status: "finished", calledAt_ms: 1 }),
        call({ agentId: "run2", status: "running", calledAt_ms: 5 }),
        call({ agentId: "run1", status: "running", calledAt_ms: 2 }),
        call({ agentId: "idle", status: "idle", calledAt_ms: 1 }),
        call({ agentId: "gone", status: "host_unavailable", calledAt_ms: 9 }),
        call({ agentId: "fail", status: "failed", calledAt_ms: 9 }),
        call({ agentId: "perm", status: "needs_permission", calledAt_ms: 9 }),
      ],
      [],
    );
    expect(rows.map((row) => row.address.agentId)).toEqual([
      "perm",
      "fail",
      "gone",
      "run1",
      "run2",
      "idle",
      "done",
    ]);
  });

  it("names the host by its label or server id, and the agent by its title or id prefix", () => {
    const [row] = selectRemoteCallRows(
      [call({ agentId: "0123456789abcdef", hostLabel: "  ", title: null })],
      [],
    );
    expect(row?.hostLabel).toBe("srv_b");
    expect(row?.title).toBe("01234567");
    const [labelled] = selectRemoteCallRows([call({ agentId: "x", title: " Review " })], []);
    expect(labelled?.hostLabel).toBe("build");
    expect(labelled?.title).toBe("Review");
  });
});

const ROW: RemoteCallRow = {
  key: "srv_b:a",
  address: { serverId: "srv_b", agentId: "a" },
  hostLabel: "build",
  title: "Agent a",
  status: "running",
  calledAtMs: 1,
  updatedAtMs: 1,
};

describe("remote call status", () => {
  it.each<[RemoteCallStatus, string, string, "success" | "error" | "muted"]>([
    ["running", "Running", "running", "muted"],
    ["needs_permission", "Needs permission", "needs_input", "muted"],
    ["finished", "Finished", "done", "success"],
    ["failed", "Failed", "failed", "error"],
    ["idle", "Idle", "done", "muted"],
    ["host_unavailable", "Host unavailable", "done", "muted"],
  ])("%s shows the chip %s", (status, chip, bucket, variant) => {
    expect(remoteCallStatusLabel(i18n.t, status)).toBe(chip);
    expect(remoteCallStatusBucket(status)).toBe(bucket);
    expect(remoteCallBadgeVariant(status)).toBe(variant);
  });
});

describe("decideRemoteCallOpen", () => {
  const FINISHED = { ...ROW, status: "finished" as const };

  it.each(["online", "connecting", "idle"] as const)("opens the agent of an %s host", (status) => {
    expect(decideRemoteCallOpen(FINISHED, () => status)).toEqual({
      kind: "open",
      address: ROW.address,
    });
  });

  it("does not open a row whose host is unavailable, even when this app reaches the host", () => {
    expect(decideRemoteCallOpen({ ...ROW, status: "host_unavailable" }, () => "online")).toEqual({
      kind: "unavailable",
    });
  });

  it.each(["offline", "error", null] as const)(
    "does not open a cached copy of a finished call when the host is %s",
    (status) => {
      expect(decideRemoteCallOpen(FINISHED, () => status)).toEqual({ kind: "unavailable" });
    },
  );
});

describe("track pill with remote calls", () => {
  const rows = (calls: RemoteAgentCall[]) => selectRemoteCallRows(calls, []);

  it("appears with only remote calls, naming them apart from subagents", () => {
    expect(
      buildSubagentPillPresentation(i18n.t, [], rows([call({ agentId: "a", status: "idle" })])),
    ).toEqual({
      segments: [{ bucket: null, text: "1 remote call" }],
      accessibilityLabel: "1 remote call",
    });
    expect(
      buildSubagentPillPresentation(
        i18n.t,
        [child("srv_a", "c")],
        rows([
          call({ agentId: "a", status: "finished" }),
          call({ agentId: "b", status: "host_unavailable" }),
        ]),
      ).segments,
    ).toEqual([
      { bucket: null, text: "1 subagent" },
      { bucket: null, text: "2 remote calls" },
    ]);
  });

  it("counts active calls in the same states as children", () => {
    expect(
      buildSubagentPillPresentation(
        i18n.t,
        [{ ...child("srv_a", "c"), status: "running" }],
        rows([
          call({ agentId: "a", status: "running" }),
          call({ agentId: "b", status: "needs_permission" }),
          call({ agentId: "d", status: "failed" }),
          call({ agentId: "e", status: "host_unavailable" }),
        ]),
      ).segments,
    ).toEqual([
      { bucket: "needs_input", text: "1 needs input" },
      { bucket: "failed", text: "1 failed" },
      { bucket: "running", text: "2 working" },
    ]);
  });
});
