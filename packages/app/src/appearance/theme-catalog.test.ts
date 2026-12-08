import { describe, expect, it } from "vitest";
import { darkTheme } from "@/styles/theme";
import type { PluginThemeOption } from "@/plugins/themes";
import { resolveThemeCatalog } from "./theme-catalog";

const PLUGIN_THEME: PluginThemeOption = {
  id: "catppuccin/theme/mocha",
  serverId: "host-a",
  name: "Catppuccin Mocha",
  swatch: "#1e1e2e",
  theme: darkTheme,
};

function catalog(input: {
  theme: Parameters<typeof resolveThemeCatalog>[0]["theme"];
  id?: string;
}) {
  const selected: string[] = [];
  const options = resolveThemeCatalog({
    theme: input.theme,
    pluginThemeId: input.id ?? null,
    pluginThemes: [PLUGIN_THEME],
    labelForBuiltIn: (name) => `label:${name}`,
    onSelectBuiltIn: (name) => selected.push(`built-in:${name}`),
    onSelectPlugin: (option) => selected.push(`plugin:${option.id}`),
  });
  return { options, selected };
}

describe("resolveThemeCatalog (Paseo #12215)", () => {
  it("lists the Settings order, then plugin themes, and routes selection", () => {
    const { options, selected } = catalog({ theme: "dark" });
    expect(options.map((option) => option.id)).toEqual([
      "gumloop",
      "light",
      "dark",
      "auto",
      "gumloopDark",
      "zinc",
      "midnight",
      "claude",
      "ghostty",
      "pureBlack",
      "catppuccin/theme/mocha",
    ]);
    expect(options.find((option) => option.selected)?.id).toBe("dark");
    options.find((option) => option.id === "pureBlack")?.select();
    options.find((option) => option.id === "catppuccin/theme/mocha")?.select();
    expect(selected).toEqual(["built-in:pureBlack", "plugin:catppuccin/theme/mocha"]);
  });

  it("reports colour schemes and the System swatch", () => {
    const { options } = catalog({ theme: "auto" });
    const byId = new Map(options.map((option) => [option.id, option]));
    expect(byId.get("auto")).toMatchObject({ swatch: null, colorScheme: null, selected: true });
    expect(byId.get("gumloop")?.colorScheme).toBe("light");
    expect(byId.get("light")?.colorScheme).toBe("light");
    expect(byId.get("gumloopDark")?.colorScheme).toBe("dark");
    expect(byId.get("pureBlack")?.colorScheme).toBe("dark");
  });

  it("selects the installed plugin theme, and falls back to Gumloop when it is gone", () => {
    expect(
      catalog({ theme: "plugin", id: PLUGIN_THEME.id }).options.find((option) => option.selected)
        ?.id,
    ).toBe(PLUGIN_THEME.id);
    expect(
      catalog({ theme: "plugin", id: "missing" }).options.find((option) => option.selected)?.id,
    ).toBe("gumloop");
  });
});
