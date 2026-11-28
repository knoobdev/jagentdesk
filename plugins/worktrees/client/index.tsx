import { GitFork } from "lucide-react-native";
import type { BuiltinClientHost } from "../../../packages/app/src/plugins/builtin/host-api";
import { WorktreesInspectorTab } from "./inspector-tab";
import { WorktreesProjectPanel } from "./project-panel";
import { WorktreesScreen } from "./screen";

export function register(app: BuiltinClientHost) {
  const destination = {
    id: "worktrees",
    title: "Worktrees",
    icon: GitFork,
    group: "Tools" as const,
    route: (serverId: string) => `/h/${encodeURIComponent(serverId)}/worktrees`,
    routeSegment: "worktrees",
  };
  app.sidebarDestination(destination);
  app.mobileDrawerEntry(destination);
  // Its own left column: the project list (spec 03 §18), not the workspace tree.
  app.leftPanel("worktrees", WorktreesProjectPanel);
  app.screen("worktrees", WorktreesScreen);
  app.inspectorTab({
    id: "worktrees",
    title: "Worktrees",
    icon: GitFork,
    component: WorktreesInspectorTab,
  });
}
