import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SessionOutboundMessage } from "@jagentdesk/protocol/messages";
import { afterEach, beforeEach, expect, test } from "vitest";
import { RemoteApprovalStore } from "./agent/remote-approvals.js";
import { RemoteApprovalsSession } from "./remote-approvals-session.js";

const PC = { key: "device:pc-1", label: "Office PC" };

let home: string;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "remote-approvals-session-"));
});
afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

test("changes reach a subscriber in order even when an older one is slower to describe", async () => {
  const store = new RemoteApprovalStore({ home });
  const sent: SessionOutboundMessage[] = [];
  const firstTitle = deferred();
  let titleLookups = 0;
  const session = new RemoteApprovalsSession({
    store: () => store,
    // The first lookup (for the first change) is slow; later ones answer at once.
    chatTitle: async () => {
      titleLookups++;
      if (titleLookups === 1) await firstTitle.promise;
      return "Lane";
    },
    delivery: {
      begin: () => ({
        id: "sub-1",
        emit: (message: SessionOutboundMessage) => void sent.push(message),
        release: async () => {},
      }),
    },
    emit: (message) => void sent.push(message),
  });
  await session.dispatch({
    type: "remote.approvals.list.request",
    requestId: "req-1",
    observe: true,
  });

  await store.grant({ kind: "chat", agentId: "chat-a" }, PC);
  await store.grant({ kind: "host" }, PC);
  firstTitle.resolve();
  await new Promise((resolve) => setTimeout(resolve, 20));

  const changes = sent.flatMap((message) =>
    message.type === "remote.approvals.changed" ? [message.payload.rules.length] : [],
  );
  expect(sent[0]!.type).toBe("remote.approvals.list.response");
  expect(changes.at(-1)).toBe(2);
  expect(changes).toEqual([...changes].sort());
});
