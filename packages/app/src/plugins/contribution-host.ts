const preferredHosts = new Map<string, string>();

export function getPreferredPluginContributionHost(contributionId: string): string | null {
  return preferredHosts.get(contributionId) ?? null;
}

export function rememberPluginContributionHost(contributionId: string, serverId: string): void {
  preferredHosts.set(contributionId, serverId);
}

/**
 * The host a plugin's screens share: the host last picked on one of its screens (Paseo #12122).
 * A plugin action that runs everywhere runs there when the user is on no screen of that plugin.
 */
export function pluginScreensHostKey(pluginId: string): string {
  return `${pluginId}/screens`;
}
