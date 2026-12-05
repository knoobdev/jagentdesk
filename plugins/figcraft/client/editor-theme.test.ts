import { describe, expect, it } from "vitest";
import {
  darkClaudeTheme,
  darkGhosttyTheme,
  darkMidnightTheme,
  darkPureBlackTheme,
  darkTheme,
  darkZincTheme,
  gumloopDarkTheme,
  gumloopLightTheme,
  lightTheme,
} from "../../../packages/app/src/styles/theme";
import { figcraftHostTheme, toHex } from "./editor-theme";

// The editor takes the app's theme (ADR-0088 §3) through figcraftSetTheme, which refuses any
// entry that isn't `#rrggbb[aa]` under one of FigCraft's token names.

const THEMES = {
  light: lightTheme,
  dark: darkTheme,
  zinc: darkZincTheme,
  midnight: darkMidnightTheme,
  claude: darkClaudeTheme,
  ghostty: darkGhosttyTheme,
  pureBlack: darkPureBlackTheme,
  gumloop: gumloopLightTheme,
  gumloopDark: gumloopDarkTheme,
};

describe("figcraftHostTheme", () => {
  for (const [name, theme] of Object.entries(THEMES)) {
    it(`maps the ${name} theme to valid tokens in its scheme's slot`, () => {
      const host = figcraftHostTheme(theme.colors, theme.colorScheme);
      const tokens = host.dark ? host.darkTokens : host.light;
      const other = host.dark ? host.light : host.darkTokens;
      expect(host.dark).toBe(theme.colorScheme === "dark");
      expect(Object.keys(other)).toEqual([]);
      for (const [token, color] of Object.entries(tokens))
        expect(color, token).toMatch(/^#[0-9a-f]{6}([0-9a-f]{2})?$/);
      // The panels, text and accent all come from the app.
      for (const token of ["bg", "panel", "text", "text_secondary", "accent", "border", "menu"])
        expect(tokens, token).toHaveProperty(token);
    });
  }

  it("follows a theme change", () => {
    const a = figcraftHostTheme(darkTheme.colors, "dark").darkTokens;
    const b = figcraftHostTheme(darkClaudeTheme.colors, "dark").darkTokens;
    expect(a.accent).not.toBe(b.accent);
  });
});

describe("toHex", () => {
  it("normalises the colour forms the themes use", () => {
    expect(toHex("#ABC")).toBe("#aabbcc");
    expect(toHex("#20744A")).toBe("#20744a");
    expect(toHex("rgb(255, 0, 16)")).toBe("#ff0010");
    expect(toHex("rgba(255, 255, 255, 0.08)")).toBe("#ffffff14");
  });

  it("refuses what FigCraft can't read", () => {
    expect(toHex("transparent")).toBeNull();
    expect(toHex("hsl(0 0% 0%)")).toBeNull();
  });
});
