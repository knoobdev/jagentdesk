import { openExternalUrl } from "@/utils/open-external-url";

/**
 * Opens an MCP sign-in page (spec 46.4). Desktop: the system browser through Electron's opener;
 * browser: a new tab. The redirect comes back as a deep link or to the daemon's loopback port.
 */
export async function openMcpSignIn(url: string): Promise<void> {
  await openExternalUrl(url);
}
