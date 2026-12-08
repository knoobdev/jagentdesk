import { describe, expect, it } from "vitest";
import { contrastRatio, paintHexOver } from "@/utils/color";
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
} from "./theme";

// Paseo #12095 / #12094 on JAgentDesk's Paseo palettes. The thresholds are Paseo's
// theme-contrast.test.ts values.
const HOVER_STEP = 1.05;
const SELECTED_STEP = 1.15;
const SELECTED_OVER_HOVER_STEP = 1.05;
const FOCUS_OVER_ACCENT_STEP = 1.2;

const paseoThemes = {
  light: lightTheme,
  dark: darkTheme,
  zinc: darkZincTheme,
  midnight: darkMidnightTheme,
  claude: darkClaudeTheme,
  ghostty: darkGhosttyTheme,
  pureBlack: darkPureBlackTheme,
};

describe("page-surface hover and selected fills (Paseo #12095)", () => {
  it.each(Object.entries(paseoThemes))("%s separates hover and selected rows", (_name, theme) => {
    const colors = theme.colors;
    expect(contrastRatio(colors.surface0, colors.surfaceHover)).toBeGreaterThanOrEqual(HOVER_STEP);
    expect(contrastRatio(colors.surface0, colors.surfaceSelected)).toBeGreaterThanOrEqual(
      SELECTED_STEP,
    );
    expect(contrastRatio(colors.surfaceHover, colors.surfaceSelected)).toBeGreaterThanOrEqual(
      SELECTED_OVER_HOVER_STEP,
    );
  });

  it("keeps Light's selected fill below surface3", () => {
    const colors = lightTheme.colors;
    expect(contrastRatio(colors.surface0, colors.surfaceSelected)).toBeLessThan(
      contrastRatio(colors.surface0, colors.surface3),
    );
  });

  it("keeps Pure Black's upper surface ramp separated", () => {
    const colors = darkPureBlackTheme.colors;
    expect(contrastRatio(colors.surfaceSelected, colors.surface3)).toBeGreaterThanOrEqual(1.25);
    expect(contrastRatio(colors.borderAccent, colors.surface3)).toBeGreaterThanOrEqual(1.15);
    expect(contrastRatio(colors.surface3, colors.surface4)).toBeGreaterThanOrEqual(1.35);
  });

  it("keeps Gumloop on its own scale", () => {
    expect(gumloopLightTheme.colors.surfaceHover).toBe(gumloopLightTheme.colors.surface2);
    expect(gumloopLightTheme.colors.surfaceSelected).toBe(gumloopLightTheme.colors.surface3);
    expect(gumloopDarkTheme.colors.surfaceHover).toBe(gumloopDarkTheme.colors.surface1);
    expect(gumloopDarkTheme.colors.surfaceSelected).toBe(gumloopDarkTheme.colors.surface2);
  });
});

describe("focused input border (Paseo #12094)", () => {
  it.each(
    Object.entries({ ...paseoThemes, gumloop: gumloopLightTheme, gumloopDark: gumloopDarkTheme }),
  )("%s steps borderFocus off the resting border", (_name, theme) => {
    const colors = theme.colors;
    const surface1 = paintHexOver(colors.surface0, colors.surface1);
    const accent = paintHexOver(surface1, colors.borderAccent);
    const focus = paintHexOver(surface1, colors.borderFocus);
    expect(contrastRatio(accent, focus)).toBeGreaterThanOrEqual(FOCUS_OVER_ACCENT_STEP);
  });
});
