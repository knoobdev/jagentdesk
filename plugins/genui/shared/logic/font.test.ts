import { describe, expect, it } from "vitest";
import {
  DEFAULT_CODE_FONT_SIZE,
  DEFAULT_CONTENT_FONT_SIZE,
  DEFAULT_MONO_FONT,
  DEFAULT_WEB_MONO_FALLBACK,
  DEFAULT_WEB_UI_FALLBACK,
  formatWebFontStack,
  parseHostFontSizes,
  parseHostMonoFont,
  readThemeFontSizes,
  readThemeMonoFont,
  readThemeUiFont,
  resolveMonoFont,
  resolveTypography,
  resolveUiFont,
  sanitizeCssFontStack,
  sanitizeFontFamily,
  scaleFontSize,
  scaleLineHeight,
} from "./font";

describe("host monospace font resolution", () => {
  it("sanitizes valid font names and rejects unsafe CSS or control chars", () => {
    expect(sanitizeFontFamily("  BlexMono Nerd Font Mono  ")).toBe("BlexMono Nerd Font Mono");
    expect(sanitizeFontFamily("")).toBeNull();
    expect(sanitizeFontFamily("   ")).toBeNull();
    expect(sanitizeFontFamily("Fira Code; background: red")).toBeNull();
    expect(sanitizeFontFamily("JetBrains Mono <script>")).toBeNull();
    expect(sanitizeFontFamily("Mono\nFont")).toBeNull();
    expect(sanitizeFontFamily("a".repeat(201))).toBeNull();
  });

  it("extracts mono font from theme.typography when present", () => {
    expect(readThemeMonoFont({ typography: { fontFamily: { mono: "BlexMono Nerd Font Mono" } } })).toBe(
      "BlexMono Nerd Font Mono",
    );
    expect(readThemeMonoFont({ colors: {} })).toBeNull();
    expect(readThemeMonoFont(null)).toBeNull();
  });

  it("parses monoFontFamily from Paseo settings JSON safely", () => {
    expect(parseHostMonoFont(JSON.stringify({ monoFontFamily: "JetBrains Mono" }))).toBe("JetBrains Mono");
    expect(parseHostMonoFont(JSON.stringify({ monoFontFamily: "Bad;Font" }))).toBeNull();
    expect(parseHostMonoFont("not-json")).toBeNull();
    expect(parseHostMonoFont("[]")).toBeNull();
    expect(parseHostMonoFont(null)).toBeNull();
  });

  it("formats web CSS font stacks with quotes and concrete monospace fallbacks", () => {
    expect(formatWebFontStack("BlexMono Nerd Font Mono")).toBe(
      `"BlexMono Nerd Font Mono", ${DEFAULT_WEB_MONO_FALLBACK}`,
    );
    expect(formatWebFontStack("Cascadia Mono")).toBe(
      '"Cascadia Mono", ui-monospace, SFMono-Regular, Consolas, Menlo, "Liberation Mono", monospace',
    );
    expect(formatWebFontStack("Consolas")).toBe(
      '"Consolas", ui-monospace, SFMono-Regular, "Cascadia Mono", Menlo, "Liberation Mono", monospace',
    );
    expect(formatWebFontStack('"Fira Code", monospace')).toBe('"Fira Code", monospace');
    expect(formatWebFontStack("ui-monospace, monospace")).toBe("ui-monospace, monospace");
    expect(formatWebFontStack(null)).toBe(DEFAULT_WEB_MONO_FALLBACK);
  });

  it("prefers theme typography, falls back to Paseo app-settings and legacy settings on web", () => {
    const store = new Map<string, string>([
      ["@jagentdesk:app-settings", JSON.stringify({ monoFontFamily: "BlexMono Nerd Font Mono" })],
      ["@jagentdesk:settings", JSON.stringify({ monoFontFamily: "Legacy Mono" })],
    ]);
    const read = (key: string) => store.get(key) ?? null;

    expect(
      resolveMonoFont({
        theme: { typography: { fontFamily: { mono: "Theme Mono" } } },
        platform: "web",
        readSetting: read,
      }),
    ).toBe(`"Theme Mono", ${DEFAULT_WEB_MONO_FALLBACK}`);

    expect(resolveMonoFont({ theme: {}, platform: "web", readSetting: read })).toBe(
      `"BlexMono Nerd Font Mono", ${DEFAULT_WEB_MONO_FALLBACK}`,
    );

    store.delete("@jagentdesk:app-settings");
    expect(resolveMonoFont({ theme: {}, platform: "web", readSetting: read })).toBe(
      `"Legacy Mono", ${DEFAULT_WEB_MONO_FALLBACK}`,
    );

    store.clear();
    expect(resolveMonoFont({ theme: {}, platform: "web", readSetting: read })).toBe(
      DEFAULT_WEB_MONO_FALLBACK,
    );
  });

  it("uses unquoted font family on native and falls back to monospace", () => {
    expect(
      resolveMonoFont({
        theme: { typography: { fontFamily: { mono: "Menlo" } } },
        platform: "ios",
      }),
    ).toBe("Menlo");

    expect(resolveMonoFont({ theme: {}, platform: "android" })).toBe(DEFAULT_MONO_FONT);
  });

  it("extracts and clamps font sizes from theme.typography", () => {
    expect(readThemeFontSizes({ typography: { fontSize: { content: 16, ui: 13, code: 15 } } })).toEqual({
      content: 16,
      code: 15,
    });
    expect(readThemeFontSizes({ typography: { fontSize: { ui: 15 } } })).toEqual({ content: 15 });
    expect(readThemeFontSizes({ typography: { fontSize: { content: 99, code: 4 } } })).toEqual({
      content: 21,
      code: 9,
    });
    expect(readThemeFontSizes({ colors: {} })).toEqual({});
  });

  it("parses contentFontSize, uiBaseFontSize fallback, and codeFontSize from host settings", () => {
    expect(
      parseHostFontSizes(JSON.stringify({ contentFontSize: 16, uiBaseFontSize: 14, codeFontSize: 15 })),
    ).toEqual({ content: 16, code: 15 });
    expect(parseHostFontSizes(JSON.stringify({ uiBaseFontSize: "15", codeFontSize: "13" }))).toEqual({
      content: 15,
      code: 13,
    });
    expect(parseHostFontSizes(JSON.stringify({ contentFontSize: 5, codeFontSize: 40 }))).toEqual({
      content: 10,
      code: 22,
    });
    expect(parseHostFontSizes("not-json")).toEqual({});
    expect(parseHostFontSizes(null)).toEqual({});
  });

  it("resolves combined host typography with theme priority and web storage fallback", () => {
    const store = new Map<string, string>([
      [
        "@jagentdesk:app-settings",
        JSON.stringify({
          monoFontFamily: "BlexMono Nerd Font Mono",
          contentFontSize: 16,
          codeFontSize: 15,
        }),
      ],
    ]);
    const read = (key: string) => store.get(key) ?? null;

    const webFromHost = resolveTypography({ theme: {}, platform: "web", readSetting: read });
    expect(webFromHost.monoFont).toBe(`"BlexMono Nerd Font Mono", ${DEFAULT_WEB_MONO_FALLBACK}`);
    expect(webFromHost.contentFontSize).toBe(16);
    expect(webFromHost.codeFontSize).toBe(15);
    expect(webFromHost.bodyScale).toBeCloseTo(16 / DEFAULT_CONTENT_FONT_SIZE);
    expect(webFromHost.codeScale).toBeCloseTo(15 / DEFAULT_CODE_FONT_SIZE);

    const partialTheme = resolveTypography({
      theme: { typography: { fontSize: { content: 18 } } },
      platform: "web",
      readSetting: read,
    });
    expect(partialTheme.contentFontSize).toBe(18);
    expect(partialTheme.codeFontSize).toBe(15);

    const nativeDefaults = resolveTypography({ theme: {}, platform: "ios", readSetting: read });
    expect(nativeDefaults.contentFontSize).toBe(DEFAULT_CONTENT_FONT_SIZE);
    expect(nativeDefaults.codeFontSize).toBe(DEFAULT_CODE_FONT_SIZE);
    expect(nativeDefaults.bodyScale).toBe(1);
    expect(nativeDefaults.codeScale).toBe(1);
  });

  it("scales fontSize and lineHeight cleanly with 0.5px precision and safe floors", () => {
    expect(scaleFontSize(12.5, 1)).toBe(12.5);
    expect(scaleFontSize(14, 16 / 14)).toBe(16);
    expect(scaleFontSize(12, 15 / 12)).toBe(15);
    expect(scaleFontSize(10, 0.5)).toBe(8);
    expect(scaleLineHeight(18, 1, 12)).toBe(18);
    expect(scaleLineHeight(18, 15 / 12, 15)).toBe(23);
    expect(scaleLineHeight(10, 1.5, 20)).toBe(20);
  });

  it("extracts and formats host UI font family with sans-serif fallback on web", () => {
    expect(readThemeUiFont({ typography: { fontFamily: { ui: "Inter" } } })).toBe("Inter");
    expect(readThemeUiFont({ typography: { fontFamily: { ui: "Bad;Font" } } })).toBeNull();
    expect(formatWebFontStack("Inter", DEFAULT_WEB_UI_FALLBACK)).toBe(
      '"Inter", ui-sans-serif, system-ui, sans-serif',
    );
    expect(formatWebFontStack('"Inter", sans-serif', DEFAULT_WEB_UI_FALLBACK)).toBe(
      '"Inter", sans-serif',
    );

    expect(
      resolveUiFont({ theme: { typography: { fontFamily: { ui: "Inter" } } }, platform: "web" }),
    ).toBe('"Inter", ui-sans-serif, system-ui, sans-serif');
    expect(
      resolveUiFont({ theme: { typography: { fontFamily: { ui: "Inter" } } }, platform: "ios" }),
    ).toBe("Inter");
    expect(resolveUiFont({ theme: {}, platform: "web" })).toBeNull();

    const combined = resolveTypography({
      theme: { typography: { fontFamily: { ui: "Inter" } } },
      platform: "web",
    });
    expect(combined.uiFont).toBe('"Inter", ui-sans-serif, system-ui, sans-serif');
  });

  it("preserves already-normalized long CSS font stacks while rejecting unsafe characters", () => {
    const rawLong = Array.from({ length: 12 }, (_, i) => `Custom Font ${i}`).join(", ");
    expect(rawLong.length).toBeLessThanOrEqual(200);
    const normalizedUi = formatWebFontStack(rawLong, DEFAULT_WEB_UI_FALLBACK);
    expect(normalizedUi.length).toBeGreaterThan(200);
    expect(sanitizeCssFontStack(normalizedUi, DEFAULT_WEB_UI_FALLBACK)).toBe(normalizedUi);
    const normalizedMono = formatWebFontStack(rawLong, DEFAULT_WEB_MONO_FALLBACK);
    expect(normalizedMono.length).toBeGreaterThan(250);
    expect(sanitizeCssFontStack(normalizedMono, DEFAULT_WEB_MONO_FALLBACK)).toBe(normalizedMono);
    expect(sanitizeCssFontStack('"Bad"; color: red', DEFAULT_WEB_UI_FALLBACK)).toBe(
      DEFAULT_WEB_UI_FALLBACK,
    );
    expect(sanitizeCssFontStack(null, DEFAULT_WEB_MONO_FALLBACK)).toBe(DEFAULT_WEB_MONO_FALLBACK);
  });
});
