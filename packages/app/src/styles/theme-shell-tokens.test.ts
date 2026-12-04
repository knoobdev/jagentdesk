import { describe, expect, it } from "vitest";
import {
  PASEO_SHELL_TOKEN_SOURCES,
  buildDarkSemanticColors,
  buildLightSemanticColors,
  darkClaudeTheme,
  darkGhosttyTheme,
  darkMidnightTheme,
  darkPureBlackTheme,
  darkTheme,
  darkZincTheme,
  gumloopDarkTheme,
  gumloopLightTheme,
  lightTheme,
} from "./theme";

// ADR-0084: every theme renders the Gumloop shell and only maps its colours into the shell's
// token names. A Paseo palette takes a Gumloop token it lacks from the token listed in
// PASEO_SHELL_TOKEN_SOURCES.
const paseoThemes = {
  light: lightTheme,
  dark: darkTheme,
  zinc: darkZincTheme,
  midnight: darkMidnightTheme,
  claude: darkClaudeTheme,
  ghostty: darkGhosttyTheme,
  pureBlack: darkPureBlackTheme,
};

// The Gumloop token names the shell reads (spec 38 §2, §4.2).
const SHELL_COLOR_TOKENS = [
  "surfaceSidebar",
  "surfaceSidebarHover",
  "selectedRow",
  "surfaceSidebarSelected",
  "accentPink",
  "statusSuccess",
  "statusWarning",
  "statusDanger",
  "statusSuccessBackground",
  "statusWarningBackground",
  "statusDangerBackground",
  "foreground",
  "foregroundMuted",
  "border",
] as const;

describe("Paseo themes in the one shell (ADR-0084)", () => {
  it.each(Object.entries(paseoThemes))("%s maps every token in the table", (_name, theme) => {
    const colors = theme.colors as unknown as Record<string, unknown>;
    for (const [token, source] of Object.entries(PASEO_SHELL_TOKEN_SOURCES)) {
      expect(colors[token], `${token} <- ${source}`).toBe(colors[source]);
    }
  });

  it.each(
    Object.entries({ ...paseoThemes, gumloop: gumloopLightTheme, gumloopDark: gumloopDarkTheme }),
  )("%s carries every shell colour token", (_name, theme) => {
    const colors = theme.colors as unknown as Record<string, unknown>;
    for (const token of SHELL_COLOR_TOKENS) {
      expect(colors[token], token).toMatch(/^(#|rgba?\()/);
    }
  });

  it("keeps the selected row one step above the hover fill", () => {
    for (const theme of Object.values(paseoThemes)) {
      expect(theme.colors.selectedRow).not.toBe(theme.colors.surfaceSidebarHover);
    }
  });

  it("applies the table in the palette builders", () => {
    const dark = buildDarkSemanticColors({
      surface0: "#000001",
      surface1: "#000002",
      surface2: "#000003",
      surface3: "#000004",
      surface4: "#000005",
      surfaceDiffEmpty: "#000006",
      surfaceSidebar: "#000007",
      foregroundMuted: "#000008",
      foregroundExtraMuted: "#000009",
      border: "#00000a",
      borderAccent: "#00000b",
      accent: "#00000c",
      accentBright: "#00000d",
      destructive: "#00000e",
      terminalBlack: "#00000f",
      terminalBrightBlack: "#000010",
    });
    expect(dark.selectedRow).toBe("#000004");
    expect(dark.accentPink).toBe("#00000c");
    const light = buildLightSemanticColors({
      surface0: "#100001",
      surface1: "#100002",
      surface2: "#100003",
      surface3: "#100004",
      surface4: "#100005",
      surfaceDiffEmpty: "#100006",
      surfaceSidebar: "#100007",
      foreground: "#100011",
      foregroundMuted: "#100008",
      foregroundExtraMuted: "#100009",
      border: "#10000a",
      borderAccent: "#10000b",
      accent: "#10000c",
      accentBright: "#10000d",
      destructive: "#10000e",
      terminalBlack: "#10000f",
      terminalBrightBlack: "#100010",
    });
    expect(light.selectedRow).toBe("#100004");
    expect(light.surfaceSidebarSelected).toBe("#100004");
    expect(light.accentPink).toBe("#10000c");
  });
});
