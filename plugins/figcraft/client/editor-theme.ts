// The embedded FigCraft editor in JAgentDesk's theme (ADR-0088 §3). FigCraft draws its panels from
// `theme::Tokens` only; the JAgentDesk build takes a host theme through `figcraftSetTheme(json)`
// (vendor/figcraft/apps/figcraft-web/src/main.rs), which repaints at once, so a theme change in the
// app reaches the open editor without reloading it. FigCraft refuses unknown or malformed entries,
// and keeps its own text colour where the host's would fall under the contrast floor.

/** The app theme colours the editor uses (`theme.colors` of every JAgentDesk theme). */
export interface FigcraftHostColors {
  surface0: string;
  surface1: string;
  surface2: string;
  surface3: string;
  surfaceSidebar: string;
  foreground: string;
  foregroundMuted: string;
  foregroundExtraMuted: string;
  border: string;
  borderAccent: string;
  accent: string;
  accentBright: string;
  accentForeground?: string;
  destructive: string;
  statusSuccess?: string;
  statusWarning?: string;
}

/** `figcraftSetTheme`'s argument. */
export interface FigcraftHostTheme {
  dark: boolean;
  light: Record<string, string>;
  darkTokens: Record<string, string>;
}

/** `#rgb`, `#rrggbb`, `#rrggbbaa`, `rgb()` or `rgba()` as `#rrggbb[aa]`; null otherwise. */
export function toHex(color: string): string | null {
  const value = color.trim().toLowerCase();
  if (/^#[0-9a-f]{6}([0-9a-f]{2})?$/.test(value)) return value;
  if (/^#[0-9a-f]{3}$/.test(value))
    return `#${value
      .slice(1)
      .split("")
      .map((digit) => digit + digit)
      .join("")}`;
  const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/.exec(
    value,
  );
  if (!rgb) return null;
  const byte = (n: number) =>
    Math.round(Math.min(255, Math.max(0, n)))
      .toString(16)
      .padStart(2, "0");
  const [r, g, b] = [rgb[1], rgb[2], rgb[3]].map(Number);
  const alphaText = rgb[4];
  let alpha = 1;
  if (alphaText?.endsWith("%")) alpha = Number(alphaText.slice(0, -1)) / 100;
  else if (alphaText !== undefined) alpha = Number(alphaText);
  return `#${byte(r)}${byte(g)}${byte(b)}${alpha >= 1 ? "" : byte(alpha * 255)}`;
}

/** `color` (`#rrggbb`) at `alpha` (0–1). */
function withAlpha(color: string | null, alpha: number): string | null {
  if (!color) return null;
  const opaque = color.slice(0, 7);
  return `${opaque}${Math.round(alpha * 255)
    .toString(16)
    .padStart(2, "0")}`;
}

/** FigCraft token → the app colour it takes (names of `theme::tokens_with`). */
function tokensOf(colors: FigcraftHostColors): Record<string, string> {
  const accent = toHex(colors.accent);
  const pairs: [string, string | null][] = [
    ["bg", toHex(colors.surface0)],
    ["panel", toHex(colors.surfaceSidebar)],
    ["canvas", toHex(colors.surface1)],
    ["border", toHex(colors.border)],
    ["border_strong", toHex(colors.borderAccent)],
    ["text", toHex(colors.foreground)],
    ["text_secondary", toHex(colors.foregroundMuted)],
    ["text_tertiary", toHex(colors.foregroundExtraMuted)],
    ["icon", toHex(colors.foreground)],
    ["icon_secondary", toHex(colors.foregroundMuted)],
    ["hover", toHex(colors.surface2)],
    ["pressed", toHex(colors.surface3)],
    ["field", toHex(colors.surface1)],
    ["field_hover_border", toHex(colors.borderAccent)],
    ["accent", accent],
    ["accent_hover", toHex(colors.accentBright)],
    ["accent_on", toHex(colors.accentForeground ?? "#ffffff")],
    ["accent_text", toHex(colors.accentBright)],
    ["selected_row", withAlpha(accent, 0.33)],
    ["selected_row_child", withAlpha(accent, 0.16)],
    ["danger", toHex(colors.destructive)],
    ["success", colors.statusSuccess ? toHex(colors.statusSuccess) : null],
    ["warning", colors.statusWarning ? toHex(colors.statusWarning) : null],
    ["tab_bar", toHex(colors.surfaceSidebar)],
    ["tab_active", toHex(colors.surface0)],
    ["menu", toHex(colors.surface1)],
    ["menu_text", toHex(colors.foreground)],
    ["menu_hover", toHex(colors.surface2)],
    ["menu_dim", toHex(colors.foregroundExtraMuted)],
    ["focus", toHex(colors.accentBright)],
  ];
  const tokens: Record<string, string> = {};
  for (const [name, value] of pairs) if (value) tokens[name] = value;
  return tokens;
}

/** The host theme for `figcraftSetTheme`: the app's colours in the slot of its scheme. */
export function figcraftHostTheme(
  colors: FigcraftHostColors,
  colorScheme: "light" | "dark",
): FigcraftHostTheme {
  const tokens = tokensOf(colors);
  const dark = colorScheme === "dark";
  return { dark, light: dark ? {} : tokens, darkTokens: dark ? tokens : {} };
}
