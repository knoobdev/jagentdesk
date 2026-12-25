import { describe, expect, it, vi } from "vitest";
import type { AgentSnapshotPayload } from "@jagentdesk/protocol/messages";
import type { CreateAgentRequestOptions } from "@jagentdesk/client/internal/daemon-client";
import { runDockChatCreate, type DockChatCreateSteps } from "./dock-chat-create";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const OPTIONS: CreateAgentRequestOptions = {
  provider: "mock",
  cwd: "/repo",
  title: "Pixel agent",
  initialPrompt: "hello",
  clientMessageId: "msg-1",
};

function agent(id: string): AgentSnapshotPayload {
  return { id } as AgentSnapshotPayload;
}

describe("runDockChatCreate", () => {
  it("saves choices, encodes images and creates the workspace together, then creates the agent", async () => {
    const prefs = deferred<void>();
    const images = deferred<CreateAgentRequestOptions["images"]>();
    const workspace = deferred<{ workspaceId: string; cwd: string }>();
    const createAgent = vi.fn(async (_options: CreateAgentRequestOptions) => agent("agent-1"));
    const createWorkspace = vi.fn(() => workspace.promise);
    const encodeImages = vi.fn(() => images.promise);
    const persistPreferences = vi.fn(() => prefs.promise);

    const created = runDockChatCreate({
      options: OPTIONS,
      persistPreferences,
      encodeImages,
      createWorkspace,
      createAgent,
    });

    // All three started before any of them finished.
    expect(persistPreferences).toHaveBeenCalledTimes(1);
    expect(encodeImages).toHaveBeenCalledTimes(1);
    expect(createWorkspace).toHaveBeenCalledWith({ cwd: "/repo", title: "Pixel agent" });

    workspace.resolve({ workspaceId: "ws-1", cwd: "/repo" });
    images.resolve([{ data: "aGk=", mimeType: "image/png" }]);
    await Promise.resolve();
    expect(createAgent).not.toHaveBeenCalled();
    prefs.resolve();

    await expect(created).resolves.toEqual(agent("agent-1"));
    expect(createAgent).toHaveBeenCalledWith({
      ...OPTIONS,
      workspaceId: "ws-1",
      cwd: "/repo",
      images: [{ data: "aGk=", mimeType: "image/png" }],
    });
  });

  it("keeps the agent in the folder's workspace when the dock makes none", async () => {
    const createAgent = vi.fn(async (_options: CreateAgentRequestOptions) => agent("agent-2"));
    await runDockChatCreate({
      options: OPTIONS,
      persistPreferences: async () => {},
      encodeImages: async () => undefined,
      createWorkspace: null,
      createAgent,
    });
    expect(createAgent).toHaveBeenCalledWith(OPTIONS);
  });

  it("sends the message when the composer's choices cannot be saved", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const createAgent = vi.fn(async (_options: CreateAgentRequestOptions) => agent("agent-3"));
    await expect(
      runDockChatCreate({
        options: OPTIONS,
        persistPreferences: async () => {
          throw new Error("storage full");
        },
        encodeImages: async () => undefined,
        createWorkspace: null,
        createAgent,
      }),
    ).resolves.toEqual(agent("agent-3"));
    expect(createAgent).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("does not create the agent when the workspace cannot be created", async () => {
    const createAgent = vi.fn(async (_options: CreateAgentRequestOptions) => agent("agent-4"));
    const steps: DockChatCreateSteps = {
      options: OPTIONS,
      persistPreferences: async () => {},
      encodeImages: async () => {
        throw new Error("image unreadable");
      },
      createWorkspace: async () => {
        throw new Error("Open a project for /repo first");
      },
      createAgent,
    };
    await expect(runDockChatCreate(steps)).rejects.toThrow(/Open a project|image unreadable/);
    expect(createAgent).not.toHaveBeenCalled();
  });
});
