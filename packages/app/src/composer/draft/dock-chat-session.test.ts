import { describe, expect, it, vi } from "vitest";
import type { AgentSnapshotPayload } from "@jagentdesk/protocol/messages";
import type { CreateAgentRequestOptions } from "@jagentdesk/client/internal/daemon-client";
import type { DraftCreateAttempt } from "./create-flow";
import { runDockChatCreate } from "./dock-chat-create";
import {
  dockChatWorkspace,
  getDockChatSession,
  inFlightDockChatRun,
  settleDockChatSession,
  startDockChatRun,
  type DockChatSession,
} from "./dock-chat-session";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

let dockCounter = 0;
function freshSession(): DockChatSession {
  dockCounter += 1;
  return getDockChatSession("srv", `dock-${dockCounter}`);
}

function attempt(clientMessageId: string): DraftCreateAttempt {
  return { clientMessageId, text: "Open the camera", timestamp: new Date(0) };
}

const COMPOSER = { text: "Open the camera", attachments: [] };

function agent(id: string): AgentSnapshotPayload {
  return { id } as AgentSnapshotPayload;
}

describe("dock chat session", () => {
  it("is the same for the same dock, so a remounted dock keeps its draft", () => {
    const first = getDockChatSession("srv", "remote-device-draft-pixel");
    const again = getDockChatSession("srv", "remote-device-draft-pixel");
    expect(again).toBe(first);
    expect(getDockChatSession("srv", "workbench-draft-srv")).not.toBe(first);
  });

  it("resumes the running create for the same message instead of sending a second one", async () => {
    const session = freshSession();
    const created = deferred<AgentSnapshotPayload>();
    const create = vi.fn(() => created.promise);

    const sent = startDockChatRun(session, {
      attempt: attempt("msg-1"),
      cwd: "/repo",
      composer: COMPOSER,
      create,
    });
    // The dock left and came back: it finds the run and continues it.
    expect(inFlightDockChatRun(session)?.attempt.clientMessageId).toBe("msg-1");
    const resumed = startDockChatRun(session, {
      attempt: attempt("msg-1"),
      cwd: "/repo",
      composer: COMPOSER,
      create,
    });

    created.resolve(agent("agent-1"));
    await expect(sent).resolves.toEqual(agent("agent-1"));
    await expect(resumed).resolves.toEqual(agent("agent-1"));
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("keeps a failure for a dock that comes back after it happened", async () => {
    const session = freshSession();
    const created = deferred<AgentSnapshotPayload>();
    const sent = startDockChatRun(session, {
      attempt: attempt("msg-2"),
      cwd: "/repo",
      composer: { text: "Install the build", attachments: [] },
      create: () => created.promise,
    });
    created.reject(new Error("Provider could not start"));
    await expect(sent).rejects.toThrow("Provider could not start");

    expect(inFlightDockChatRun(session)).toBeNull();
    expect(session.run?.outcome).toEqual({
      status: "failed",
      error: new Error("Provider could not start"),
    });
    expect(session.run?.composer.text).toBe("Install the build");

    settleDockChatSession(session, session.run!.outcome!);
    expect(session.run).toBeNull();
    expect(getDockChatSession("srv", `dock-${dockCounter}`)).toBe(session);
  });

  it("starts a fresh draft once the agent was created and shown", async () => {
    const session = freshSession();
    const sent = startDockChatRun(session, {
      attempt: attempt("msg-3"),
      cwd: "/repo",
      composer: COMPOSER,
      create: async () => agent("agent-3"),
    });
    await sent;
    settleDockChatSession(session, { status: "created", result: agent("agent-3") });
    const next = getDockChatSession("srv", `dock-${dockCounter}`);
    expect(next).not.toBe(session);
    expect(next.draftId).not.toBe(session.draftId);
  });

  it("uses one workspace when the first create fails and the second send succeeds", async () => {
    const session = freshSession();
    const createWorkspace = vi.fn(async () => ({ workspaceId: "ws-1", cwd: "/repo-ws-1" }));
    const listed = (workspaceId: string) => workspaceId === "ws-1";
    const createAgent = vi
      .fn<(options: CreateAgentRequestOptions) => Promise<AgentSnapshotPayload>>()
      .mockRejectedValueOnce(new Error("Provider could not start"))
      .mockResolvedValueOnce(agent("agent-4"));
    const send = () =>
      runDockChatCreate({
        options: { provider: "mock", cwd: "/repo", initialPrompt: "hi" },
        persistPreferences: async () => {},
        encodeImages: async () => undefined,
        createWorkspace: (input) =>
          dockChatWorkspace(session, input.cwd, () => createWorkspace(), listed),
        createAgent,
      });

    await expect(send()).rejects.toThrow("Provider could not start");
    await expect(send()).resolves.toEqual(agent("agent-4"));
    expect(createWorkspace).toHaveBeenCalledTimes(1);
    expect(createAgent).toHaveBeenLastCalledWith(
      expect.objectContaining({ workspaceId: "ws-1", cwd: "/repo-ws-1" }),
    );
  });

  it("makes a new workspace when the next send is for another folder", async () => {
    const session = freshSession();
    let made = 0;
    const create = async () => {
      made += 1;
      return { workspaceId: `ws-${made}`, cwd: `/ws-${made}` };
    };
    await dockChatWorkspace(session, "/repo-a", create, () => true);
    await expect(dockChatWorkspace(session, "/repo-b", create, () => true)).resolves.toEqual({
      workspaceId: "ws-2",
      cwd: "/ws-2",
    });
  });

  it("makes a new workspace when the host no longer lists the failed attempt's one", async () => {
    const session = freshSession();
    let made = 0;
    const create = async () => {
      made += 1;
      return { workspaceId: `ws-${made}`, cwd: `/ws-${made}` };
    };
    const hostWorkspaces = new Set<string>();
    const listed = (workspaceId: string) => hostWorkspaces.has(workspaceId);

    const first = await dockChatWorkspace(session, "/repo", create, listed);
    hostWorkspaces.add(first.workspaceId);
    // The create failed; the user archived that workspace before sending again.
    hostWorkspaces.delete(first.workspaceId);
    const second = await dockChatWorkspace(session, "/repo", create, listed);
    expect(second).toEqual({ workspaceId: "ws-2", cwd: "/ws-2" });
    hostWorkspaces.add(second.workspaceId);
    // Still listed: the next send after another failure uses it again.
    await expect(dockChatWorkspace(session, "/repo", create, listed)).resolves.toBe(second);
    expect(made).toBe(2);
  });
});
