import { afterEach, describe, expect, it } from "vitest";
import type { DaemonClient } from "@jagentdesk/client/internal/daemon-client";
import { normalizeWorkspaceDescriptor, useSessionStore } from "@/stores/session-store";
import { isDockWorkspaceListed } from "./dock-workspace";

const SERVER = "dock-workspace-test";

function workspace(id: string, archivingAt: string | null = null) {
  return normalizeWorkspaceDescriptor({
    id,
    projectId: "project-1",
    projectDisplayName: "Project 1",
    projectRootPath: "/repo",
    workspaceDirectory: `/repo-${id}`,
    projectKind: "git",
    workspaceKind: "checkout",
    name: "Pixel lab",
    archivingAt,
    status: "done",
    statusEnteredAt: null,
    activityAt: null,
    diffStat: null,
    scripts: [],
  });
}

afterEach(() => {
  useSessionStore.getState().clearSession(SERVER);
});

describe("isDockWorkspaceListed", () => {
  it("is true only while the host lists the workspace and is not archiving it", () => {
    const store = useSessionStore.getState();
    store.initializeSession(SERVER, null as unknown as DaemonClient);
    expect(isDockWorkspaceListed(SERVER, "ws-1")).toBe(false);

    store.seedWorkspaces(SERVER, [workspace("ws-1")]);
    expect(isDockWorkspaceListed(SERVER, "ws-1")).toBe(true);

    store.mergeWorkspaces(SERVER, [workspace("ws-1", new Date(0).toISOString())]);
    expect(isDockWorkspaceListed(SERVER, "ws-1")).toBe(false);

    store.removeWorkspace(SERVER, "ws-1");
    expect(isDockWorkspaceListed(SERVER, "ws-1")).toBe(false);
    expect(isDockWorkspaceListed("unknown-server", "ws-1")).toBe(false);
  });
});
