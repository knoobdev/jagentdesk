import {
  DEFAULT_USAGE_PREFERENCES,
  UsagePreferencesSchema,
  type UsagePreferences,
} from "@/usage/preferences";
import { isSyntaxThemeId, type SyntaxThemeId } from "@jagentdesk/highlight/themes";
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  normalizeNotificationPreferences,
  type NotificationPreferences,
} from "@jagentdesk/protocol/notification-preferences";
import type { QueryClient } from "@tanstack/react-query";
import type { DesktopSettings } from "@/desktop/settings/desktop-settings";
import { parseAppLanguage, type AppLanguage } from "@/i18n/locales";
import {
  DEFAULT_CONTENT_MAX_WIDTH,
  DEFAULT_THEME,
  PLUGIN_THEME_PREFERENCE,
  THEME_TO_UNISTYLES,
  type ThemeName,
} from "@/styles/theme";

export const APP_SETTINGS_KEY = "@jagentdesk:app-settings";
export const APP_SETTINGS_QUERY_KEY = ["app-settings"];
// COMPAT(predecessorSettings): one-way read/migration from the old storage
// namespace. New settings are written only under the JAgentDesk namespace.
const LEGACY_SETTINGS_KEY = "@jagentdesk:settings";

export type SendShortcut = "enter" | "mod-enter";

export type SendBehavior = "interrupt" | "steer" | "queue";
export type ServiceUrlBehavior = "ask" | "in-app" | "external";
export type WorkspaceTitleSource = "title" | "branch";
export type ChatDisplay = "full" | "collapseToolCalls" | "collapseTurns";
export type ToolCallDetailLevel = "overview" | "detailed";

const VALID_THEMES = new Set<string>([
  ...Object.keys(THEME_TO_UNISTYLES),
  "auto",
  PLUGIN_THEME_PREFERENCE,
]);
// Bumped when the default theme changes. A settings file written before the bump that still has
// the old default ("auto" = follow the system with the built-in themes) moves to the new
// default once; any theme the user picked on purpose is kept, and so is a later choice of auto.
const DEFAULT_THEME_VERSION = 2;
const VALID_SERVICE_URL_BEHAVIORS = new Set<ServiceUrlBehavior>(["ask", "in-app", "external"]);
const VALID_WORKSPACE_TITLE_SOURCES = new Set<WorkspaceTitleSource>(["title", "branch"]);
const VALID_TOOL_CALL_DETAIL_LEVELS = new Set<ToolCallDetailLevel>(["overview", "detailed"]);
export const DEFAULT_TERMINAL_SCROLLBACK_LINES = 10_000;
export const MIN_TERMINAL_SCROLLBACK_LINES = 0;
export const MAX_TERMINAL_SCROLLBACK_LINES = 1_000_000;
export const DEFAULT_UI_FONT_SIZE = 16; // == FONT_SIZE.base
export const MIN_UI_FONT_SIZE = 11;
export const MAX_UI_FONT_SIZE = 24;
export const DEFAULT_CODE_FONT_SIZE = 12; // == FONT_SIZE.code
export const MIN_CODE_FONT_SIZE = 9;
export const MAX_CODE_FONT_SIZE = 22; // line-height 1.5×22=33 stays safe
export const MAX_FONT_FAMILY_LENGTH = 200;
export { DEFAULT_CONTENT_MAX_WIDTH };
const WIDE_CONTENT_MAX_WIDTH = 1200;
export type ContentWidthPreset = "default" | "wide" | "full";
type ContentWidth = ContentWidthPreset | number;

export type AppSettingsUpdate =
  | Partial<AppSettings>
  | ((current: AppSettings) => Partial<AppSettings>);
export interface AppSettings {
  usage: UsagePreferences;
  usageInSidebar: boolean;
  theme: ThemeName | "auto" | typeof PLUGIN_THEME_PREFERENCE;
  /** The selected plugin-contributed theme when `theme` is "plugin". */
  pluginThemeId: string | null;
  filePanelAssociations: Record<string, string>;
  defaultThemeVersion: number;
  language: AppLanguage;
  sendBehavior: SendBehavior;
  sendShortcut: SendShortcut;
  serviceUrlBehavior: ServiceUrlBehavior;
  terminalScrollbackLines: number;
  uiFontFamily: string; // "" = platform default UI stack
  monoFontFamily: string; // "" = platform default mono stack
  uiFontSize: number; // clamped px, default 16
  codeFontSize: number; // clamped px, default 12
  contentWidth: ContentWidth;
  syntaxTheme: SyntaxThemeId; // default "one"
  workspaceTitleSource: WorkspaceTitleSource;
  sidebarPluginRowBadgeItems: Record<string, boolean>;
  autoExpandReasoning: boolean;
  toolCallDetailLevel: ToolCallDetailLevel;
  chatDisplay: ChatDisplay;
  chatOutlineEnabled: boolean;
  vimKeybindings: boolean;
  /** Per-device OS and push notification preferences (Settings → This device → Notifications). */
  notifications: NotificationPreferences;
}

export interface Settings extends AppSettings {
  manageBuiltInDaemon: boolean;
}

type StoredAppSettings = Partial<AppSettings> & {
  compactToolCalls?: unknown;
  contentMaxWidth?: unknown;
};

export const DEFAULT_CLIENT_SETTINGS: AppSettings = {
  usage: DEFAULT_USAGE_PREFERENCES,
  usageInSidebar: true,
  theme: DEFAULT_THEME,
  pluginThemeId: null,
  filePanelAssociations: {},
  defaultThemeVersion: DEFAULT_THEME_VERSION,
  language: "system",
  sendBehavior: "steer",
  sendShortcut: "enter",
  serviceUrlBehavior: "ask",
  terminalScrollbackLines: DEFAULT_TERMINAL_SCROLLBACK_LINES,
  uiFontFamily: "",
  monoFontFamily: "",
  uiFontSize: DEFAULT_UI_FONT_SIZE,
  codeFontSize: DEFAULT_CODE_FONT_SIZE,
  contentWidth: "default",
  syntaxTheme: "one",
  workspaceTitleSource: "title",
  sidebarPluginRowBadgeItems: {},
  autoExpandReasoning: false,
  toolCallDetailLevel: "detailed",
  chatDisplay: "collapseTurns",
  chatOutlineEnabled: true,
  vimKeybindings: false,
  notifications: DEFAULT_NOTIFICATION_PREFERENCES,
};

export const DEFAULT_APP_SETTINGS: Settings = {
  ...DEFAULT_CLIENT_SETTINGS,
  manageBuiltInDaemon: true,
};

export interface KeyValueStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
}

export interface DesktopSettingsBridge {
  isElectron(): boolean;
  loadDesktopSettings(): Promise<DesktopSettings>;
  migrateLegacyDesktopSettings(input: { manageBuiltInDaemon?: boolean }): Promise<void>;
}

export interface SettingsDeps {
  storage: KeyValueStorage;
  desktop: DesktopSettingsBridge;
}

export async function saveAppSettings(input: {
  queryClient: QueryClient;
  updates: AppSettingsUpdate;
  deps: SettingsDeps;
}): Promise<void> {
  const storedCurrent =
    input.queryClient.getQueryData<AppSettings>(APP_SETTINGS_QUERY_KEY) ??
    (await loadAppSettingsFromStorage(input.deps));
  const current = normalizeAppSettings(storedCurrent);
  const patch = typeof input.updates === "function" ? input.updates(current) : input.updates;
  const next = { ...current, ...patch };
  input.queryClient.setQueryData<AppSettings>(APP_SETTINGS_QUERY_KEY, next);
  await input.deps.storage.setItem(APP_SETTINGS_KEY, JSON.stringify(next));
}

export async function loadAppSettingsFromStorage(deps: SettingsDeps): Promise<AppSettings> {
  try {
    const stored = await deps.storage.getItem(APP_SETTINGS_KEY);
    if (stored) {
      const parsed = JSON.parse(stored);
      const normalized = normalizeAppSettings(parsed);
      if (
        parsed.defaultThemeVersion !== DEFAULT_THEME_VERSION ||
        parsed.theme !== normalized.theme
      ) {
        await deps.storage.setItem(APP_SETTINGS_KEY, JSON.stringify(normalized));
      }
      return normalized;
    }

    const legacyStored = await deps.storage.getItem(LEGACY_SETTINGS_KEY);
    if (legacyStored) {
      const legacyParsed = JSON.parse(legacyStored) as Record<string, unknown>;
      const next = {
        ...DEFAULT_CLIENT_SETTINGS,
        ...pickAppSettingsFromLegacy(legacyParsed),
      } satisfies AppSettings;
      await deps.storage.setItem(APP_SETTINGS_KEY, JSON.stringify(next));
      return next;
    }

    await deps.storage.setItem(APP_SETTINGS_KEY, JSON.stringify(DEFAULT_CLIENT_SETTINGS));
    return DEFAULT_CLIENT_SETTINGS;
  } catch (error) {
    console.error("[AppSettings] Failed to load settings:", error);
    throw error;
  }
}

export async function loadSettingsFromStorage(deps: SettingsDeps): Promise<Settings> {
  const legacyDesktopSettings = deps.desktop.isElectron()
    ? await loadLegacyDesktopSettingsFromStorage(deps.storage)
    : null;
  const appSettings = await loadAppSettingsFromStorage(deps);

  if (!deps.desktop.isElectron()) {
    return {
      ...DEFAULT_APP_SETTINGS,
      ...appSettings,
    };
  }

  if (legacyDesktopSettings) {
    await deps.desktop.migrateLegacyDesktopSettings(legacyDesktopSettings);
  }

  const desktopSettings = await deps.desktop.loadDesktopSettings();
  return {
    ...DEFAULT_APP_SETTINGS,
    ...appSettings,
    manageBuiltInDaemon: desktopSettings.daemon.manageBuiltInDaemon,
  };
}

export function normalizeAppSettings(value: unknown): AppSettings {
  const stored =
    typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as StoredAppSettings)
      : {};
  const settings = { ...DEFAULT_CLIENT_SETTINGS, ...pickAppSettings(stored) };
  const storedVersion =
    typeof stored.defaultThemeVersion === "number" ? stored.defaultThemeVersion : 0;
  if (
    storedVersion < DEFAULT_THEME_VERSION &&
    (stored.theme === undefined || stored.theme === "auto")
  ) {
    settings.theme = DEFAULT_THEME;
  }
  // COMPAT(gumloopTheme): added in v0.9.59, remove after 2027-06-01.
  const legacyTheme: unknown = stored.theme;
  if (legacyTheme === "clickup") settings.theme = "gumloop";
  if (legacyTheme === "clickupDark") settings.theme = "gumloopDark";
  settings.usage = UsagePreferencesSchema.parse(stored.usage ?? DEFAULT_USAGE_PREFERENCES);
  settings.usageInSidebar = stored.usageInSidebar !== false;
  settings.notifications = normalizeNotificationPreferences(stored.notifications);

  settings.chatDisplay = parseChatDisplay(stored);
  settings.defaultThemeVersion = DEFAULT_THEME_VERSION;
  return settings;
}

function parseToolCallDetailLevel(stored: StoredAppSettings): ToolCallDetailLevel | null {
  if (stored.toolCallDetailLevel !== undefined) {
    if (
      typeof stored.toolCallDetailLevel === "string" &&
      VALID_TOOL_CALL_DETAIL_LEVELS.has(stored.toolCallDetailLevel)
    ) {
      return stored.toolCallDetailLevel;
    }
    // COMPAT(toolCallDetailLevelConcise): removed in v0.1.107; legacy "concise" values
    // deliberately follow the unknown-value fallback. Remove after 2027-01-14.
    return "overview";
  }
  if (typeof stored.compactToolCalls === "boolean") {
    // COMPAT(compactToolCalls): migrated in v0.1.105, remove after 2027-01-12.
    return stored.compactToolCalls ? "overview" : "detailed";
  }
  return null;
}

function pickBooleanAppSettings(stored: StoredAppSettings): Partial<AppSettings> {
  const result: Partial<AppSettings> = {};
  if (typeof stored.vimKeybindings === "boolean") {
    result.vimKeybindings = stored.vimKeybindings;
  }
  if (typeof stored.chatOutlineEnabled === "boolean") {
    result.chatOutlineEnabled = stored.chatOutlineEnabled;
  }
  return result;
}

function pickThemeSettings(stored: StoredAppSettings, result: Partial<AppSettings>): void {
  if (typeof stored.theme === "string" && VALID_THEMES.has(stored.theme)) {
    result.theme = stored.theme;
  }
  if (
    stored.filePanelAssociations &&
    typeof stored.filePanelAssociations === "object" &&
    !Array.isArray(stored.filePanelAssociations)
  ) {
    result.filePanelAssociations = Object.fromEntries(
      Object.entries(stored.filePanelAssociations).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string",
      ),
    );
  }
  if (typeof stored.pluginThemeId === "string" || stored.pluginThemeId === null) {
    result.pluginThemeId = stored.pluginThemeId;
  }
}

function pickSidebarPluginSettings(stored: StoredAppSettings, result: Partial<AppSettings>): void {
  if (
    stored.sidebarPluginRowBadgeItems &&
    typeof stored.sidebarPluginRowBadgeItems === "object" &&
    !Array.isArray(stored.sidebarPluginRowBadgeItems)
  ) {
    result.sidebarPluginRowBadgeItems = Object.fromEntries(
      Object.entries(stored.sidebarPluginRowBadgeItems).filter(
        (entry): entry is [string, boolean] => typeof entry[1] === "boolean",
      ),
    );
  }
}

function pickAppSettings(stored: StoredAppSettings): Partial<AppSettings> {
  const result: Partial<AppSettings> = {};
  pickThemeSettings(stored, result);
  if (stored.sendShortcut === "enter" || stored.sendShortcut === "mod-enter")
    result.sendShortcut = stored.sendShortcut;
  const language = parseAppLanguage(stored.language);
  if (language !== null) {
    result.language = language;
  }
  if (stored.sendBehavior === "interrupt" || stored.sendBehavior === "queue") {
    result.sendBehavior = stored.sendBehavior;
  }
  if (
    typeof stored.serviceUrlBehavior === "string" &&
    VALID_SERVICE_URL_BEHAVIORS.has(stored.serviceUrlBehavior)
  ) {
    result.serviceUrlBehavior = stored.serviceUrlBehavior;
  }
  const terminalScrollbackLines = parseTerminalScrollbackLines(stored.terminalScrollbackLines);
  if (terminalScrollbackLines !== null) {
    result.terminalScrollbackLines = terminalScrollbackLines;
  }
  const uiFontFamily = sanitizeFontFamily(stored.uiFontFamily);
  if (uiFontFamily !== null) {
    result.uiFontFamily = uiFontFamily;
  }
  const monoFontFamily = sanitizeFontFamily(stored.monoFontFamily);
  if (monoFontFamily !== null) {
    result.monoFontFamily = monoFontFamily;
  }
  const uiFontSize = parseClampedFontSize(stored.uiFontSize, {
    min: MIN_UI_FONT_SIZE,
    max: MAX_UI_FONT_SIZE,
  });
  if (uiFontSize !== null) {
    result.uiFontSize = uiFontSize;
  }
  const codeFontSize = parseClampedFontSize(stored.codeFontSize, {
    min: MIN_CODE_FONT_SIZE,
    max: MAX_CODE_FONT_SIZE,
  });
  if (codeFontSize !== null) {
    result.codeFontSize = codeFontSize;
  }
  result.contentWidth = normalizeContentWidth(stored);

  if (typeof stored.syntaxTheme === "string" && isSyntaxThemeId(stored.syntaxTheme)) {
    result.syntaxTheme = stored.syntaxTheme;
  }
  Object.assign(result, pickBooleanAppSettings(stored));
  if (
    typeof stored.workspaceTitleSource === "string" &&
    VALID_WORKSPACE_TITLE_SOURCES.has(stored.workspaceTitleSource)
  ) {
    result.workspaceTitleSource = stored.workspaceTitleSource;
  }
  if (typeof stored.autoExpandReasoning === "boolean") {
    result.autoExpandReasoning = stored.autoExpandReasoning;
  }
  pickSidebarPluginSettings(stored, result);
  const toolCallDetailLevel = parseToolCallDetailLevel(stored);
  if (toolCallDetailLevel !== null) {
    result.toolCallDetailLevel = toolCallDetailLevel;
  }
  return result;
}

function pickAppSettingsFromLegacy(legacy: Record<string, unknown>): Partial<AppSettings> {
  const result: Partial<AppSettings> = {};
  if (legacy.theme === "dark" || legacy.theme === "light" || legacy.theme === "auto") {
    result.theme = legacy.theme;
  }
  return result;
}

export function parseTerminalScrollbackLines(value: unknown): number | null {
  let numericValue = NaN;
  if (typeof value === "number") {
    numericValue = value;
  } else if (typeof value === "string" && value.trim().length > 0) {
    numericValue = Number(value);
  }
  if (!Number.isFinite(numericValue)) {
    return null;
  }
  return Math.min(
    MAX_TERMINAL_SCROLLBACK_LINES,
    Math.max(MIN_TERMINAL_SCROLLBACK_LINES, Math.floor(numericValue)),
  );
}

function normalizeContentWidth(stored: StoredAppSettings): ContentWidth {
  const width = stored.contentWidth;
  if (width === "default" || width === "wide" || width === "full") return width;
  if (typeof width === "number" && Number.isFinite(width))
    return parseClampedFontSize(width, { min: 600, max: 4000 }) ?? "default";
  // COMPAT(contentMaxWidth): added in v0.9.59, remove after 2027-05-24 once stored presets are established.
  if (typeof stored.contentMaxWidth === "number" && Number.isFinite(stored.contentMaxWidth))
    return parseClampedFontSize(stored.contentMaxWidth, { min: 600, max: 4000 }) ?? "default";
  return "default";
}

export function resolveContentMaxWidth({
  contentWidth,
}: Pick<AppSettings, "contentWidth">): number | undefined {
  switch (contentWidth) {
    case "default":
      return DEFAULT_CONTENT_MAX_WIDTH;
    case "wide":
      return WIDE_CONTENT_MAX_WIDTH;
    case "full":
      return undefined;
    default:
      return contentWidth;
  }
}

export function parseClampedFontSize(
  value: unknown,
  bounds: { min: number; max: number },
): number | null {
  let numericValue = NaN;
  if (typeof value === "number") {
    numericValue = value;
  } else if (typeof value === "string" && value.trim().length > 0) {
    numericValue = Number(value);
  }
  if (!Number.isFinite(numericValue)) {
    return null;
  }
  return Math.min(bounds.max, Math.max(bounds.min, Math.floor(numericValue)));
}

export function sanitizeFontFamily(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return ""; // explicit empty = default
  }
  if (trimmed.length > MAX_FONT_FAMILY_LENGTH) {
    return null;
  }
  if (/[;{}<>]/.test(trimmed)) {
    return null; // would break the web CSS font-family declaration
  }
  if ([...trimmed].some((char) => char.charCodeAt(0) <= 0x1f)) {
    return null; // control chars would corrupt the font-family string
  }
  // Unistyles serializes theme values into one shared stylesheet. An unfinished
  // string, escape, comment, or block consumes the declarations that follow.
  let quote: string | null = null;
  let escaped = false;
  for (const char of trimmed) {
    if (escaped) {
      escaped = false;
    } else if (char === "\\") {
      escaped = true;
    } else if (quote !== null) {
      if (char === quote) quote = null;
    } else if (char === "'" || char === '"') {
      quote = char;
    } else if (/[()[\]/*]/.test(char)) {
      return null;
    }
  }
  return quote === null && !escaped ? trimmed : null;
}

async function loadLegacyDesktopSettingsFromStorage(storage: KeyValueStorage): Promise<{
  manageBuiltInDaemon?: boolean;
} | null> {
  const stored = await loadRendererSettingsPayload(storage);
  if (!stored) {
    return null;
  }

  const result: {
    manageBuiltInDaemon?: boolean;
  } = {};

  if (typeof stored.manageBuiltInDaemon === "boolean") {
    result.manageBuiltInDaemon = stored.manageBuiltInDaemon;
  }
  return Object.keys(result).length > 0 ? result : null;
}

async function loadRendererSettingsPayload(
  storage: KeyValueStorage,
): Promise<Record<string, unknown> | null> {
  const current = await storage.getItem(APP_SETTINGS_KEY);
  if (current) {
    return JSON.parse(current) as Record<string, unknown>;
  }

  const legacy = await storage.getItem(LEGACY_SETTINGS_KEY);
  if (!legacy) {
    return null;
  }
  return JSON.parse(legacy) as Record<string, unknown>;
}

function parseChatDisplay(stored: StoredAppSettings): ChatDisplay {
  if (
    stored.chatDisplay === "full" ||
    stored.chatDisplay === "collapseToolCalls" ||
    stored.chatDisplay === "collapseTurns"
  )
    return stored.chatDisplay;
  // COMPAT(chatDisplay): added in v0.9.59, remove after 2027-05-25 once stored settings carry chatDisplay.
  if (
    stored.toolCallDetailLevel === "overview" ||
    (stored.toolCallDetailLevel as unknown) === "concise" ||
    stored.compactToolCalls === true
  )
    return "collapseToolCalls";
  return "full";
}
