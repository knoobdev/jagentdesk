/**
 * The workspace screen on display registers how it closes a tab, so a close a plugin asks for
 * (Paseo #11328 `workspaceLayout.close`) asks the same unsaved-work and destructive questions as
 * the tab's close button and does the same cleanup (archiving an agent, killing a terminal).
 */
type CloseWorkspaceTab = (tabId: string) => Promise<void> | void;

const closers = new Map<string, CloseWorkspaceTab>();

export function registerWorkspaceTabCloser(
  workspaceKey: string,
  close: CloseWorkspaceTab,
): () => void {
  closers.set(workspaceKey, close);
  return () => {
    if (closers.get(workspaceKey) === close) closers.delete(workspaceKey);
  };
}

export function getWorkspaceTabCloser(workspaceKey: string): CloseWorkspaceTab | null {
  return closers.get(workspaceKey) ?? null;
}
