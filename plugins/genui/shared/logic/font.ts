export const DEFAULT_MONO_FONT = "monospace";
export const DEFAULT_WEB_MONO_FALLBACK =
  'ui-monospace, SFMono-Regular, "Cascadia Mono", Consolas, Menlo, "Liberation Mono", monospace';
export const DEFAULT_WEB_UI_FALLBACK = "ui-sans-serif, system-ui, sans-serif";
export const DEFAULT_CONTENT_FONT_SIZE = 14;
export const DEFAULT_CODE_FONT_SIZE = 12;
export const HOST_SETTINGS_KEYS = ["@jagentdesk:app-settings", "@jagentdesk:settings"] as const;

const MAX_FONT_LENGTH = 200;
const MAX_NORMALIZED_FONT_LENGTH = 420;
const CONTENT_FONT_MIN = 10;
const CONTENT_FONT_MAX = 21;
const CODE_FONT_MIN = 9;
const CODE_FONT_MAX = 22;
const MIN_SCALED_FONT_SIZE = 8;

const GENERIC_FAMILIES = new Set([
  "monospace",
  "ui-monospace",
  "serif",
  "sans-serif",
  "system-ui",
  "cursive",
  "fantasy",
]);

export interface HostFontSizes {
  readonly content?: number;
  readonly code?: number;
}

export interface HostTypography {
  readonly uiFont: string | null;
  readonly monoFont: string;
  readonly contentFontSize: number;
  readonly codeFontSize: number;
  readonly bodyScale: number;
  readonly codeScale: number;
}

export const DEFAULT_TYPOGRAPHY: HostTypography = {
  uiFont: null,
  monoFont: DEFAULT_MONO_FONT,
  contentFontSize: DEFAULT_CONTENT_FONT_SIZE,
  codeFontSize: DEFAULT_CODE_FONT_SIZE,
  bodyScale: 1,
  codeScale: 1,
};

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 31 || code === 127) return true;
  }
  return false;
}

function clampFontSize(value: unknown, min: number, max: number): number | null {
  let num = Number.NaN;
  if (typeof value === "number") {
    num = value;
  } else if (typeof value === "string" && value.trim().length > 0) {
    num = Number(value);
  }
  if (!Number.isFinite(num)) return null;
  return Math.min(max, Math.max(min, Math.floor(num)));
}

export function sanitizeFontFamily(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_FONT_LENGTH) return null;
  if (/[<>{}();]/.test(trimmed) || hasControlChar(trimmed)) return null;
  return trimmed;
}

/** Validates an already-normalized CSS font stack without re-applying the raw-input length cap. */
export function sanitizeCssFontStack(value: string | null | undefined, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_NORMALIZED_FONT_LENGTH) return fallback;
  if (/[<>{}();]/.test(trimmed) || hasControlChar(trimmed)) return fallback;
  return trimmed;
}

export function readThemeMonoFont(theme: unknown): string | null {
  if (typeof theme !== "object" || theme === null) return null;
  const typography = (theme as { typography?: unknown }).typography;
  if (typeof typography !== "object" || typography === null) return null;
  const fontFamily = (typography as { fontFamily?: unknown }).fontFamily;
  if (typeof fontFamily !== "object" || fontFamily === null) return null;
  return sanitizeFontFamily((fontFamily as { mono?: unknown }).mono);
}

export function readThemeUiFont(theme: unknown): string | null {
  if (typeof theme !== "object" || theme === null) return null;
  const typography = (theme as { typography?: unknown }).typography;
  if (typeof typography !== "object" || typography === null) return null;
  const fontFamily = (typography as { fontFamily?: unknown }).fontFamily;
  if (typeof fontFamily !== "object" || fontFamily === null) return null;
  return sanitizeFontFamily((fontFamily as { ui?: unknown }).ui);
}

export function readThemeFontSizes(theme: unknown): HostFontSizes {
  if (typeof theme !== "object" || theme === null) return {};
  const typography = (theme as { typography?: unknown }).typography;
  if (typeof typography !== "object" || typography === null) return {};
  const fontSize = (typography as { fontSize?: unknown }).fontSize;
  if (typeof fontSize !== "object" || fontSize === null) return {};
  const record = fontSize as { content?: unknown; ui?: unknown; code?: unknown };
  const content =
    clampFontSize(record.content, CONTENT_FONT_MIN, CONTENT_FONT_MAX) ??
    clampFontSize(record.ui, CONTENT_FONT_MIN, CONTENT_FONT_MAX);
  const code = clampFontSize(record.code, CODE_FONT_MIN, CODE_FONT_MAX);
  return {
    ...(content !== null ? { content } : {}),
    ...(code !== null ? { code } : {}),
  };
}

export function parseHostMonoFont(raw: string | null): string | null {
  if (raw === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
  return sanitizeFontFamily((parsed as { monoFontFamily?: unknown }).monoFontFamily);
}

export function parseHostFontSizes(raw: string | null): HostFontSizes {
  if (raw === null) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
  const record = parsed as {
    contentFontSize?: unknown;
    uiBaseFontSize?: unknown;
    codeFontSize?: unknown;
  };
  const content =
    clampFontSize(record.contentFontSize, CONTENT_FONT_MIN, CONTENT_FONT_MAX) ??
    clampFontSize(record.uiBaseFontSize, CONTENT_FONT_MIN, CONTENT_FONT_MAX);
  const code = clampFontSize(record.codeFontSize, CODE_FONT_MIN, CODE_FONT_MAX);
  return {
    ...(content !== null ? { content } : {}),
    ...(code !== null ? { code } : {}),
  };
}

export function formatWebFontStack(
  family: string | null | undefined,
  fallback: string = DEFAULT_WEB_MONO_FALLBACK,
): string {
  const clean = sanitizeFontFamily(family);
  if (clean === null) return fallback;

  const rawParts = clean.match(/"[^"]*"|'[^']*'|[^,]+/g) ?? [];
  const formatted: string[] = [];
  const seen = new Set<string>();

  for (const part of rawParts) {
    const trimmed = part.trim();
    if (trimmed.length === 0 || trimmed === '""' || trimmed === "''") continue;
    const unquoted = /^(['"]).*\1$/.test(trimmed)
      ? trimmed.slice(1, -1).replace(/["']/g, "").trim()
      : trimmed.replace(/["']/g, "").trim();
    if (unquoted.length === 0) continue;

    const lower = unquoted.toLowerCase();
    const token = GENERIC_FAMILIES.has(lower) ? lower : `"${unquoted}"`;
    if (seen.has(lower)) continue;
    seen.add(lower);
    formatted.push(token);
  }

  if (formatted.length === 0) return fallback;

  const rawFallbackParts = fallback.match(/"[^"]*"|'[^']*'|[^,]+/g) ?? [];
  const fallbackEntries: { token: string; key: string }[] = [];
  for (const part of rawFallbackParts) {
    const trimmed = part.trim();
    if (trimmed.length === 0) continue;
    const unquoted = /^(['"]).*\1$/.test(trimmed)
      ? trimmed.slice(1, -1).replace(/["']/g, "").trim()
      : trimmed.replace(/["']/g, "").trim();
    if (unquoted.length === 0) continue;
    fallbackEntries.push({ token: trimmed, key: unquoted.toLowerCase() });
  }
  const terminalGeneric = fallbackEntries[fallbackEntries.length - 1]?.key;
  if (terminalGeneric && !seen.has(terminalGeneric)) {
    for (const entry of fallbackEntries) {
      if (!seen.has(entry.key)) {
        seen.add(entry.key);
        formatted.push(entry.token);
      }
    }
  }

  return formatted.join(", ");
}

export function resolveMonoFont(options: {
  theme?: unknown;
  platform?: "ios" | "android" | "web";
  readSetting?: (key: string) => string | null;
}): string {
  const isWeb = options.platform === "web";
  const fromTheme = readThemeMonoFont(options.theme);
  if (fromTheme !== null) {
    return isWeb ? formatWebFontStack(fromTheme) : fromTheme;
  }

  if (isWeb && options.readSetting) {
    for (const key of HOST_SETTINGS_KEYS) {
      const fromHost = parseHostMonoFont(options.readSetting(key));
      if (fromHost !== null) {
        return formatWebFontStack(fromHost);
      }
    }
    return DEFAULT_WEB_MONO_FALLBACK;
  }

  return DEFAULT_MONO_FONT;
}

export function resolveUiFont(options: {
  theme?: unknown;
  platform?: "ios" | "android" | "web";
}): string | null {
  const fromTheme = readThemeUiFont(options.theme);
  if (fromTheme === null) return null;
  return options.platform === "web"
    ? formatWebFontStack(fromTheme, DEFAULT_WEB_UI_FALLBACK)
    : fromTheme;
}

export function resolveTypography(options: {
  theme?: unknown;
  platform?: "ios" | "android" | "web";
  readSetting?: (key: string) => string | null;
}): HostTypography {
  const uiFont = resolveUiFont(options);
  const monoFont = resolveMonoFont(options);
  const fromTheme = readThemeFontSizes(options.theme);
  let content = fromTheme.content;
  let code = fromTheme.code;

  if (options.platform === "web" && options.readSetting && (content === undefined || code === undefined)) {
    for (const key of HOST_SETTINGS_KEYS) {
      const fromHost = parseHostFontSizes(options.readSetting(key));
      if (content === undefined && fromHost.content !== undefined) content = fromHost.content;
      if (code === undefined && fromHost.code !== undefined) code = fromHost.code;
      if (content !== undefined && code !== undefined) break;
    }
  }

  const contentFontSize = content ?? DEFAULT_CONTENT_FONT_SIZE;
  const codeFontSize = code ?? DEFAULT_CODE_FONT_SIZE;
  return {
    uiFont,
    monoFont,
    contentFontSize,
    codeFontSize,
    bodyScale: contentFontSize / DEFAULT_CONTENT_FONT_SIZE,
    codeScale: codeFontSize / DEFAULT_CODE_FONT_SIZE,
  };
}

export function scaleFontSize(size: number, scale: number): number {
  if (!Number.isFinite(size) || size <= 0 || !Number.isFinite(scale) || scale <= 0 || scale === 1) {
    return size;
  }
  return Math.max(MIN_SCALED_FONT_SIZE, Math.round(size * scale * 2) / 2);
}

export function scaleLineHeight(lineHeight: number, scale: number, scaledFontSize: number): number {
  if (!Number.isFinite(lineHeight) || lineHeight <= 0 || !Number.isFinite(scale) || scale <= 0 || scale === 1) {
    return lineHeight;
  }
  return Math.max(Math.ceil(scaledFontSize), Math.round(lineHeight * scale));
}
