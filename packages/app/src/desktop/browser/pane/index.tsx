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
 * Native browser pane. The tab lives in a desktop app's webview; this shows it live through the
 * daemon (spec 04 §27f, ADR-0071) instead of polling PNG screenshots, which flooded the socket.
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
