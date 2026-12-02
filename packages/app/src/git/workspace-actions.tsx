import { GitActionsSplitButton } from "@/git/actions-split-button";
import { useGitActions } from "@/git/use-actions";
import { GIT_ACTION_ICONS } from "@/git/action-icons";

interface WorkspaceActionsProps {
  serverId: string;
  workspaceId: string;
  cwd: string;
  hideLabels?: boolean;
}

export function WorkspaceActions({
  serverId,
  workspaceId,
  cwd,
  hideLabels,
}: WorkspaceActionsProps) {
  const { gitActions } = useGitActions({
    serverId,
    workspaceId,
    cwd,
    icons: GIT_ACTION_ICONS,
  });

  return <GitActionsSplitButton gitActions={gitActions} hideLabels={hideLabels} />;
}
