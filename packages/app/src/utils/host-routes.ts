import { Buffer } from "buffer";
import { buildAgentDeepLinkRoute } from "@jagentdesk/protocol/agent-deep-link";
import {
  INTERNAL_SETTINGS_SECTION_SLUGS,
  type InternalSettingsSectionSlug,
} from "@jagentdesk/protocol/internal-link";

type NullableString = string | null | undefined;
const BASE64_WORKSPACE_ID_PREFIX = "b64_";

function stripSearchAndHash(pathname: string): string {
  const hashIndex = pathname.indexOf("#");
  const queryIndex = pathname.indexOf("?");
  const end = [hashIndex, queryIndex]
    .filter((index) => index >= 0)
    .reduce((min, index) => Math.min(min, index), pathname.length);
  return pathname.slice(0, end);
}

function extractSearch(pathname: string): string {
  const queryIndex = pathname.indexOf("?");
  if (queryIndex < 0) {
    return "";
  }
  const hashIndex = pathname.indexOf("#", queryIndex);
  return hashIndex >= 0
    ? pathname.slice(queryIndex + 1, hashIndex)
    : pathname.slice(queryIndex + 1);
}

function extractHash(pathname: string): string {
  const hashIndex = pathname.indexOf("#");
  return hashIndex >= 0 ? pathname.slice(hashIndex) : "";
}

function trimNonEmpty(value: NullableString): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function encodeSegment(value: string): string {
  return encodeURIComponent(value);
}

function decodeSegment(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function toBase64UrlNoPad(input: string): string {
  return Buffer.from(input, "utf8")
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function decodeBase64UrlNoPadUtf8(input: string): string | null {
  const normalized = input.trim();
  if (normalized.length === 0) {
    return null;
  }
  if (!/^[A-Za-z0-9_-]+$/.test(normalized)) {
    return null;
  }

  const base64 = normalized.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), "=");

  let decoded: string;
  try {
    decoded = Buffer.from(padded, "base64").toString("utf8");
  } catch {
    return null;
  }

  return decoded;
}

function tryDecodeBase64UrlNoPadUtf8(input: string): string | null {
  const normalized = input.trim();
  const decoded = decodeBase64UrlNoPadUtf8(normalized);
  if (!decoded) {
    return null;
  }

  // Validate via round-trip to avoid false positives ("workspace-1" etc).
  if (toBase64UrlNoPad(decoded) !== normalized) {
    return null;
  }

  return decoded;
}

function normalizeWorkspaceId(value: string): string {
  return value.trim();
}

function isUrlSafeWorkspaceId(value: string): boolean {
  return /^[A-Za-z0-9._~-]+$/.test(value);
}

function isLegacyPathLikeWorkspaceValue(value: string): boolean {
  return value.includes("/") || value.includes("\\") || /^[A-Za-z]:[\\/]/.test(value);
}

function hasLegacyDecodeNoise(value: string): boolean {
  for (const character of value) {
    const codePoint = character.codePointAt(0);
    if (codePoint == null) continue;
    if (codePoint < 0x20 || codePoint === 0x7f || codePoint === 0xfffd) return true;
  }
  return false;
}

function isCleanLegacyPathDecode(value: string): boolean {
  return isLegacyPathLikeWorkspaceValue(value) && !hasLegacyDecodeNoise(value);
}

export type WorkspaceOpenIntent =
  | { kind: "agent"; agentId: string }
  | { kind: "terminal"; terminalId: string }
  | { kind: "file"; path: string }
  | { kind: "draft"; draftId: string }
  | { kind: "setup"; workspaceId: string }
  | { kind: "orchestration" };

export function parseWorkspaceOpenIntent(
  value: string | null | undefined,
): WorkspaceOpenIntent | null {
  const normalized = trimNonEmpty(value);
  if (!normalized) {
    return null;
  }

  if (normalized === "orchestration") {
    return { kind: "orchestration" };
  }

  const separator = normalized.indexOf(":");
  if (separator <= 0 || separator >= normalized.length - 1) {
    return null;
  }

  const kind = normalized.slice(0, separator);
  const payload = trimNonEmpty(normalized.slice(separator + 1));
  if (!payload) {
    return null;
  }

  if (kind === "agent") {
    return { kind: "agent", agentId: payload };
  }
  if (kind === "terminal") {
    return { kind: "terminal", terminalId: payload };
  }
  if (kind === "draft") {
    return { kind: "draft", draftId: payload };
  }
  if (kind === "file") {
    const decodedPath = decodeFilePathFromPathSegment(payload);
    if (!decodedPath) {
      return null;
    }
    return { kind: "file", path: decodedPath };
  }
  if (kind === "setup") {
    const workspaceId = decodeWorkspaceIdFromPathSegment(payload);
    if (!workspaceId) {
      return null;
    }
    return { kind: "setup", workspaceId };
  }

  return null;
}

export function parseHostWorkspaceOpenIntentFromPathname(
  pathname: string,
): WorkspaceOpenIntent | null {
  return parseWorkspaceOpenIntent(getHostWorkspaceOpenParamFromPathname(pathname));
}

export function getHostWorkspaceOpenParamFromPathname(pathname: string): string | null {
  const search = extractSearch(pathname);
  if (!search) {
    return null;
  }
  const open = new URLSearchParams(search).get("open");
  return parseWorkspaceOpenIntent(open) ? open : null;
}

export function encodeWorkspaceIdForPathSegment(workspaceId: string): string {
  const normalized = trimNonEmpty(workspaceId);
  if (!normalized) {
    return "";
  }
  const id = normalizeWorkspaceId(normalized);
  if (isUrlSafeWorkspaceId(id)) {
    return id;
  }
  return `${BASE64_WORKSPACE_ID_PREFIX}${toBase64UrlNoPad(id)}`;
}

export function decodeWorkspaceIdFromPathSegment(workspaceIdSegment: string): string | null {
  const normalizedSegment = trimNonEmpty(workspaceIdSegment);
  if (!normalizedSegment) {
    return null;
  }

  const decoded = trimNonEmpty(decodeSegment(normalizedSegment));
  if (!decoded) {
    return null;
  }

  if (decoded.startsWith(BASE64_WORKSPACE_ID_PREFIX)) {
    const encodedPayload = decoded.slice(BASE64_WORKSPACE_ID_PREFIX.length);
    const prefixedDecoded =
      tryDecodeBase64UrlNoPadUtf8(encodedPayload) ?? decodeBase64UrlNoPadUtf8(encodedPayload);
    return prefixedDecoded ? normalizeWorkspaceId(prefixedDecoded) : null;
  }

  // COMPAT(legacyPathWorkspaceId): IDs were path-shaped before v0.1.95. Remove when deep-link floor >= v0.2.0.
  const base64Decoded = tryDecodeBase64UrlNoPadUtf8(decoded);
  if (base64Decoded && isCleanLegacyPathDecode(base64Decoded)) {
    return normalizeWorkspaceId(base64Decoded);
  }

  const relaxedBase64Decoded = decodeBase64UrlNoPadUtf8(decoded);
  if (relaxedBase64Decoded && isCleanLegacyPathDecode(relaxedBase64Decoded)) {
    return normalizeWorkspaceId(relaxedBase64Decoded);
  }

  return normalizeWorkspaceId(decoded);
}

export function encodeFilePathForPathSegment(filePath: string): string {
  const normalized = trimNonEmpty(filePath);
  if (!normalized) {
    return "";
  }
  return toBase64UrlNoPad(normalized);
}

export function decodeFilePathFromPathSegment(filePathSegment: string): string | null {
  const normalizedSegment = trimNonEmpty(filePathSegment);
  if (!normalizedSegment) {
    return null;
  }
  const decoded = trimNonEmpty(decodeSegment(normalizedSegment));
  if (!decoded) {
    return null;
  }
  return tryDecodeBase64UrlNoPadUtf8(decoded);
}

export function parseServerIdFromPathname(pathname: string): string | null {
  const pathOnly = stripSearchAndHash(pathname);
  const match = pathOnly.match(/^\/h\/([^/]+)(?:\/|$)/);
  if (!match) {
    return null;
  }
  const raw = match[1];
  if (!raw) {
    return null;
  }
  return trimNonEmpty(decodeSegment(raw));
}

export function parseHostAgentRouteFromPathname(
  pathname: string,
): { serverId: string; agentId: string } | null {
  const pathOnly = stripSearchAndHash(pathname);
  const match = pathOnly.match(/^\/h\/([^/]+)\/agent\/([^/]+)(?:\/|$)/);
  if (!match) {
    return null;
  }

  const [, encodedServerId, encodedAgentId] = match;
  if (!encodedServerId || !encodedAgentId) {
    return null;
  }

  const serverId = trimNonEmpty(decodeSegment(encodedServerId));
  const agentId = trimNonEmpty(decodeSegment(encodedAgentId));
  if (!serverId || !agentId) {
    return null;
  }

  return { serverId, agentId };
}

export function parseHostWorkspaceRouteFromPathname(
  pathname: string,
): { serverId: string; workspaceId: string } | null {
  const pathOnly = stripSearchAndHash(pathname);
  const match = pathOnly.match(/^\/h\/([^/]+)\/workspace\/([^/]+)\/?$/);
  if (!match) {
    return null;
  }

  const serverId = trimNonEmpty(decodeSegment(match[1]));
  if (!serverId) {
    return null;
  }

  const rawWorkspaceId = match[2];
  const workspaceId = decodeWorkspaceIdFromPathSegment(rawWorkspaceId);
  if (!workspaceId) {
    return null;
  }
  return { serverId, workspaceId };
}

export function stripHostWorkspaceRouteEchoSearch(route: string): string {
  const pathname = stripSearchAndHash(route);
  const selection = parseHostWorkspaceRouteFromPathname(pathname);
  const search = extractSearch(route);
  if (!selection || !search) {
    return route;
  }

  const params = new URLSearchParams(search);
  let didStrip = false;

  const serverId = params.get("serverId");
  if (serverId && trimNonEmpty(decodeSegment(serverId)) === selection.serverId) {
    params.delete("serverId");
    didStrip = true;
  }

  const workspaceId = params.get("workspaceId");
  if (workspaceId && decodeWorkspaceIdFromPathSegment(workspaceId) === selection.workspaceId) {
    params.delete("workspaceId");
    didStrip = true;
  }

  if (params.get("pop") === "true") {
    params.delete("pop");
    didStrip = true;
  }

  if (!didStrip) {
    return route;
  }

  const nextSearch = params.toString();
  const nextQuery = nextSearch ? `?${nextSearch}` : "";
  return `${pathname}${nextQuery}${extractHash(route)}`;
}

export function buildHostWorkspaceRoute(serverId: string, workspaceId: string) {
  const normalizedServerId = trimNonEmpty(serverId);
  const normalizedWorkspaceId = trimNonEmpty(workspaceId);
  if (!normalizedServerId || !normalizedWorkspaceId) {
    return "/" as const;
  }
  const encodedWorkspaceId = encodeWorkspaceIdForPathSegment(normalizedWorkspaceId);
  if (!encodedWorkspaceId) {
    return "/" as const;
  }
  return `/h/${encodeSegment(normalizedServerId)}/workspace/${encodeSegment(encodedWorkspaceId)}` as const;
}

export function buildHostWorkspaceOpenRoute(
  serverId: string,
  workspaceId: string,
  openIntent: string,
) {
  const base = buildHostWorkspaceRoute(serverId, workspaceId);
  const normalizedOpenIntent = trimNonEmpty(openIntent);
  if (base === "/" || !normalizedOpenIntent) {
    return base;
  }
  return `${base}?open=${encodeURIComponent(normalizedOpenIntent)}` as const;
}

export function buildHostAgentDetailRoute(serverId: string, agentId: string, workspaceId?: string) {
  const normalizedWorkspaceId = trimNonEmpty(workspaceId);
  if (normalizedWorkspaceId) {
    const normalizedAgentId = trimNonEmpty(agentId);
    if (!normalizedAgentId) {
      return "/" as const;
    }
    return buildHostWorkspaceOpenRoute(
      serverId,
      normalizedWorkspaceId,
      `agent:${normalizedAgentId}`,
    );
  }
  const normalizedServerId = trimNonEmpty(serverId);
  const normalizedAgentId = trimNonEmpty(agentId);
  if (!normalizedServerId || !normalizedAgentId) {
    return "/" as const;
  }
  return buildAgentDeepLinkRoute({
    serverId: normalizedServerId,
    agentId: normalizedAgentId,
  });
}

export function buildHostRootRoute(serverId: string) {
  const normalized = trimNonEmpty(serverId);
  if (!normalized) {
    return "/" as const;
  }
  return `/h/${encodeSegment(normalized)}` as const;
}

export function buildHostOpenProjectRoute(serverId: string) {
  const base = buildHostRootRoute(serverId);
  if (base === "/") {
    return "/" as const;
  }
  return `${base}/open-project` as const;
}

/** The host's notification list on a phone (spec 14 §8.5); desktop shows it in a popover. */
export function buildHostNotificationsRoute(serverId: string) {
  const base = buildHostRootRoute(serverId);
  if (base === "/") {
    return "/" as const;
  }
  return `${base}/notifications` as const;
}

export function isHostNotificationsPathname(pathname: string): boolean {
  return /^\/h\/[^/]+\/notifications\/?$/.test(pathname);
}

export function buildHostSessionsRoute(serverId: string) {
  const base = buildHostRootRoute(serverId);
  if (base === "/") {
    return "/" as const;
  }
  return `${base}/sessions` as const;
}

export function buildClustersRoute(serverId: string) {
  const normalized = trimNonEmpty(serverId);
  if (!normalized) {
    return "/" as const;
  }
  return `/h/${encodeSegment(normalized)}/clusters` as const;
}

export function buildDatabasesRoute(serverId: string) {
  const normalized = trimNonEmpty(serverId);
  if (!normalized) {
    return "/" as const;
  }
  return `/h/${encodeSegment(normalized)}/databases` as const;
}

export function buildDatabaseBrowseRoute(serverId: string, databaseId: string) {
  const normalizedServer = trimNonEmpty(serverId);
  const normalizedDatabase = trimNonEmpty(databaseId);
  if (!normalizedServer || !normalizedDatabase) {
    return buildDatabasesRoute(serverId);
  }
  return `/h/${encodeSegment(normalizedServer)}/database/${encodeSegment(normalizedDatabase)}` as const;
}

export function buildSkillsRoute(serverId: string) {
  const normalized = trimNonEmpty(serverId);
  if (!normalized) {
    return "/" as const;
  }
  return `/h/${encodeSegment(normalized)}/skills` as const;
}

export function buildInsightsRoute(serverId: string) {
  const normalized = trimNonEmpty(serverId);
  if (!normalized) {
    return "/" as const;
  }
  return `/h/${encodeSegment(normalized)}/insights` as const;
}

export function buildForgeRoute(serverId: string) {
  const normalized = trimNonEmpty(serverId);
  if (!normalized) {
    return "/" as const;
  }
  return `/h/${encodeSegment(normalized)}/forge` as const;
}

/** Jira surface (spec 29); `params` deep-link to a board, backlog or issue. */
export function buildJiraRoute(serverId: string, params?: Record<string, string>) {
  const normalized = trimNonEmpty(serverId);
  if (!normalized) {
    return "/" as const;
  }
  const route = `/h/${encodeSegment(normalized)}/jira` as const;
  const query = new URLSearchParams(params ?? {}).toString();
  return query ? (`${route}?${query}` as const) : route;
}

export function buildMarketplaceRoute(serverId: string) {
  const normalized = trimNonEmpty(serverId);
  if (!normalized) {
    return "/" as const;
  }
  return `/h/${encodeSegment(normalized)}/marketplace` as const;
}

export function buildDockerRoute(serverId: string) {
  const normalized = trimNonEmpty(serverId);
  if (!normalized) {
    return "/" as const;
  }
  return `/h/${encodeSegment(normalized)}/docker` as const;
}

/** Servers screen; `terminalId` deep-links back into a live SSH terminal (spec 25.13). */
export function buildServersRoute(serverId: string, options?: { terminalId?: string }) {
  const normalized = trimNonEmpty(serverId);
  if (!normalized) {
    return "/" as const;
  }
  const route = `/h/${encodeSegment(normalized)}/servers` as const;
  const terminal = trimNonEmpty(options?.terminalId);
  return terminal ? (`${route}?sshTerminal=${encodeSegment(terminal)}` as const) : route;
}

export function buildSimulatorRoute(serverId: string) {
  const normalized = trimNonEmpty(serverId);
  if (!normalized) {
    return "/" as const;
  }
  return `/h/${encodeSegment(normalized)}/simulator` as const;
}

export function buildProxyRoute(serverId: string) {
  const normalized = trimNonEmpty(serverId);
  if (!normalized) {
    return "/" as const;
  }
  return `/h/${encodeSegment(normalized)}/proxy` as const;
}

export function buildClusterWorkloadsRoute(serverId: string, clusterId: string) {
  const normalizedServer = trimNonEmpty(serverId);
  const normalizedCluster = trimNonEmpty(clusterId);
  if (!normalizedServer || !normalizedCluster) {
    return buildClustersRoute(serverId);
  }
  return `/h/${encodeSegment(normalizedServer)}/cluster/${encodeSegment(normalizedCluster)}` as const;
}

export function buildSessionsRoute() {
  return "/sessions" as const;
}

/** Schedules; with a bot, filtered to that bot's automations (spec 37.4.4 "All {{count}} automations"). */
export function buildSchedulesRoute(): "/schedules";
export function buildSchedulesRoute(bot: {
  serverId: string;
  botId: string;
}): `/schedules?${string}`;
export function buildSchedulesRoute(bot?: { serverId: string; botId: string }) {
  if (!bot) return "/schedules" as const;
  const params = new URLSearchParams({ serverId: bot.serverId, botId: bot.botId });
  return `/schedules?${params.toString()}` as const;
}

export function buildSharedSessionsRoute() {
  return "/shared-sessions" as const;
}

export function buildOpenProjectRoute() {
  return "/open-project" as const;
}

interface NewWorkspaceRouteOptions {
  serverId?: string;
  sourceDirectory?: string;
  displayName?: string;
  projectId?: string;
  draftId?: string;
  startWithOrchestration?: boolean;
}

function buildNewWorkspaceSearch(options: NewWorkspaceRouteOptions): string {
  const params = new URLSearchParams();
  const serverId = trimNonEmpty(options.serverId);
  if (serverId) {
    params.set("serverId", serverId);
  }
  if (options.sourceDirectory) {
    params.set("dir", options.sourceDirectory);
  }
  if (options.displayName) {
    params.set("name", options.displayName);
  }
  if (options.projectId) {
    params.set("projectId", options.projectId);
  }
  if (options.draftId) {
    params.set("draftId", options.draftId);
  }
  if (options.startWithOrchestration) {
    params.set("orc", "1");
  }
  return params.toString();
}

export function buildNewWorkspaceRoute(options: NewWorkspaceRouteOptions = {}) {
  const query = buildNewWorkspaceSearch(options);
  if (!query) {
    return "/new" as const;
  }
  return `/new?${query}` as const;
}

export type KnownHostRouteResolution =
  | { kind: "render" }
  | { kind: "redirect"; href: ReturnType<typeof buildOpenProjectRoute> | "/welcome" };

export function resolveKnownHostRoute(input: {
  routeServerId: string | null | undefined;
  hosts: readonly { serverId: string }[];
}): KnownHostRouteResolution {
  const routeServerId = trimNonEmpty(input.routeServerId);
  if (routeServerId && input.hosts.some((host) => host.serverId === routeServerId)) {
    return { kind: "render" };
  }

  if (input.hosts.length > 0) {
    return { kind: "redirect", href: buildOpenProjectRoute() };
  }

  return { kind: "redirect", href: "/welcome" };
}

// Settings are split by ownership: these sections live on this device; host sections are the
// daemon's own settings.
export const SETTINGS_SECTION_SLUGS = INTERNAL_SETTINGS_SECTION_SLUGS;

export type SettingsSectionSlug = InternalSettingsSectionSlug;

const LEGACY_SETTINGS_SECTION_SLUGS: Record<string, SettingsSectionSlug> = {
  connection: "hosts",
  editor: "chat",
  integrations: "general",
  permissions: "notifications",
};

export function isSettingsSectionSlug(value: string): value is SettingsSectionSlug {
  return (SETTINGS_SECTION_SLUGS as readonly string[]).includes(value);
}

export function normalizeSettingsSectionSlug(value: string): SettingsSectionSlug | null {
  if (isSettingsSectionSlug(value)) {
    return value;
  }
  return LEGACY_SETTINGS_SECTION_SLUGS[value] ?? null;
}

export const HOST_SECTION_SLUGS = [
  "providers",
  "agent-profiles",
  "tools",
  "agents",
  "orchestration",
  "projects",
  "workspaces",
  "voice",
  "usage",
  "terminals",
  "plugins",
  "mcp-servers",
  "pair-device",
  "tailscale",
  "connected-hosts",
  "daemon",
] as const;

export type HostSectionSlug = (typeof HOST_SECTION_SLUGS)[number];

// `connections` is not here: a saved host's routes moved to this device's Hosts page, so the
// host section route redirects it to `buildClientHostSettingsRoute`.
const LEGACY_HOST_SECTION_SLUGS: Record<string, HostSectionSlug> = {
  host: "daemon",
  devices: "pair-device",
};

export function isHostSectionSlug(value: string): value is HostSectionSlug {
  return (HOST_SECTION_SLUGS as readonly string[]).includes(value);
}

export function normalizeHostSectionSlug(value: string): HostSectionSlug | null {
  if (isHostSectionSlug(value)) {
    return value;
  }
  return LEGACY_HOST_SECTION_SLUGS[value] ?? null;
}

export function buildSettingsRoute() {
  return "/settings" as const;
}

export function buildSettingsSectionRoute(section: SettingsSectionSlug) {
  return `/settings/${section}` as const;
}

export function buildSettingsAddHostRoute(intentId: string | number = "1") {
  return `/settings/hosts?addHost=${encodeURIComponent(String(intentId))}` as const;
}

export function buildClientHostSettingsRoute(serverId: string) {
  const normalized = trimNonEmpty(serverId);
  if (!normalized) {
    throw new Error("buildClientHostSettingsRoute requires a non-empty serverId");
  }
  return `/settings/device-hosts/${encodeSegment(normalized)}` as const;
}

export function buildSettingsHostRoute(serverId: string) {
  const normalized = trimNonEmpty(serverId);
  if (!normalized) {
    throw new Error("buildSettingsHostRoute requires a non-empty serverId");
  }
  return `/settings/hosts/${encodeSegment(normalized)}` as const;
}

export function buildSettingsHostSectionRoute(serverId: string, section: HostSectionSlug) {
  const normalized = trimNonEmpty(serverId);
  if (!normalized) {
    throw new Error("buildSettingsHostSectionRoute requires a non-empty serverId");
  }
  return `/settings/hosts/${encodeSegment(normalized)}/${section}` as const;
}

/** One item of a feature-owned host section, such as an installed MCP server (spec 46.6). */
export function buildSettingsHostSectionItemRoute(
  serverId: string,
  section: HostSectionSlug,
  itemId: string,
) {
  const normalized = trimNonEmpty(serverId);
  if (!normalized || !itemId.trim()) {
    throw new Error("buildSettingsHostSectionItemRoute requires a serverId and itemId");
  }
  return `/settings/hosts/${encodeSegment(normalized)}/${section}/${encodeSegment(itemId)}` as const;
}

export function buildProjectsSettingsRoute(serverId: string) {
  const normalized = trimNonEmpty(serverId);
  if (!normalized) {
    throw new Error("buildProjectsSettingsRoute requires a non-empty serverId");
  }
  return `/settings/hosts/${encodeSegment(normalized)}/projects` as const;
}

export function buildProjectSettingsRoute(serverId: string, projectId: string) {
  if (!serverId.trim() || !projectId.trim()) {
    throw new Error("buildProjectSettingsRoute requires a serverId and projectId");
  }
  return `/settings/hosts/${encodeSegment(serverId)}/projects/${encodeSegment(projectId)}` as const;
}

export function normalizeProjectSettingsRouteId(value: string | string[] | undefined): string {
  const id = Array.isArray(value) ? value[0] : value;
  return typeof id === "string" ? id : "";
}

// Argo CD (spec 30.3): instances → applications of one instance → one application.
export function buildArgoCdRoute(serverId: string) {
  const normalized = trimNonEmpty(serverId);
  if (!normalized) {
    return "/" as const;
  }
  return `/h/${encodeSegment(normalized)}/argocd` as const;
}

export function buildArgoCdInstanceRoute(serverId: string, instanceId: string) {
  const normalizedServer = trimNonEmpty(serverId);
  const normalizedInstance = trimNonEmpty(instanceId);
  if (!normalizedServer || !normalizedInstance) {
    return buildArgoCdRoute(serverId);
  }
  return `/h/${encodeSegment(normalizedServer)}/argocd/${encodeSegment(normalizedInstance)}` as const;
}

export function buildArgoCdAppRoute(
  serverId: string,
  instanceId: string,
  app: { name: string; appNamespace: string | null },
) {
  const base = buildArgoCdInstanceRoute(serverId, instanceId);
  if (base === "/" || base === buildArgoCdRoute(serverId) || !app.name) return base;
  const query = new URLSearchParams({ name: app.name });
  if (app.appNamespace) query.set("ns", app.appNamespace);
  return `${base}/app?${query.toString()}` as const;
}
