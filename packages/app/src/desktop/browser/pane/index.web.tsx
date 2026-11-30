import { RemoteBrowserLiveView } from "@/browser-tabs-view/live-view";

interface BrowserPaneProps {
  browserId: string;
  serverId: string;
  workspaceId: string;
  cwd: string | null;
  isInteractive?: boolean;
  onFocusPane?: () => void;
}

/**
 * Browser web app pane: no webview here, so the tab is shown live from the desktop app holding it
 * (spec 04 §27f, ADR-0071). Electron uses `index.electron.tsx`.
 */
export function BrowserPane({ browserId, serverId, workspaceId, isInteractive }: BrowserPaneProps) {
  return (
    <RemoteBrowserLiveView
      serverId={serverId}
      workspaceId={workspaceId}
      browserId={browserId}
      isInteractive={isInteractive}
    />
  );
}
