import { getIsElectron } from "@/constants/platform";
import { createWorkspaceBrowser } from "@/desktop/browser/store";
import { useWorkspaceLayoutStore } from "@/stores/workspace-layout-store";
import { buildWorkspaceTabPersistenceKey } from "@/workspace-tabs/model";

/**
 * Opens `url` in a new in-app browser tab of the workspace. Used for loopback links of a
 * workspace on another host, which only load through that host (ADR-0065).
 */
export function openUrlInWorkspaceBrowserTab(input: {
  serverId: string;
  workspaceId: string | null | undefined;
  url: string;
}): void {
  if (!getIsElectron() || !input.workspaceId) {
    return;
  }
  const workspaceKey = buildWorkspaceTabPersistenceKey({
    serverId: input.serverId,
    workspaceId: input.workspaceId,
  });
  if (!workspaceKey) {
    return;
  }
  const { browserId } = createWorkspaceBrowser({ initialUrl: input.url });
  useWorkspaceLayoutStore.getState().openTabFocused(workspaceKey, { kind: "browser", browserId });
}
