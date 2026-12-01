import { isWeb } from "@/constants/platform";
import { getDesktopHost } from "@/desktop/host";
import { openExternalUrl } from "@/utils/open-external-url";

/** A sign-in page opener started inside the user's click, finished once the host returns the URL. */
export interface McpSignInWindow {
  open(url: string): Promise<void>;
  /** The host did not start sign-in: close what was opened for it. */
  abandon(): void;
}

/**
 * Desktop: the system browser through Electron's opener (spec 46.4). A plain browser blocks a
 * window opened after the host's reply, so it opens an empty tab during the click and points it
 * at the provider's page when the URL arrives.
 */
export function beginMcpSignIn(): McpSignInWindow {
  const electronOpener = getDesktopHost()?.opener?.openUrl;
  if (!isWeb || typeof electronOpener === "function") {
    return { open: (url) => openExternalUrl(url), abandon: () => undefined };
  }
  const tab = window.open("about:blank", "_blank");
  if (tab) tab.opener = null;
  return {
    async open(url) {
      if (tab && !tab.closed) tab.location.href = url;
      else await openExternalUrl(url);
    },
    abandon() {
      tab?.close();
    },
  };
}
