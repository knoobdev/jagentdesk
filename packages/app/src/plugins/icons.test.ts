import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { Settings } from "lucide-react-native";
import { beforeAll, describe, expect, it } from "vitest";
import { Icon, isLucideIconName, parseSerializablePluginIcon } from "./icons";
import { LUCIDE_ICON_NAMES, LUCIDE_ICON_NAMES_VERSION } from "./lucide-icon-names.generated";
import { getLucideIconSet, loadLucideIconSet } from "./lucide-icon-set";

describe("Lucide icon names", () => {
  it("validates names from the generated list without loading the icon set", () => {
    expect(getLucideIconSet()).toBeNull();
    expect(isLucideIconName("Settings")).toBe(true);
    expect(isLucideIconName("SettingsIcon")).toBe(true);
    expect(isLucideIconName("LucideSettings")).toBe(true);
    expect(isLucideIconName("NotALucideIcon")).toBe(false);
    expect(isLucideIconName("Icon")).toBe(false);
    expect(isLucideIconName("createLucideIcon")).toBe(false);
    expect(parseSerializablePluginIcon("Test", " Bot ")).toBe("Bot");
    expect(() => parseSerializablePluginIcon("Test", "NotALucideIcon")).toThrow(
      'unknown Lucide icon "NotALucideIcon"',
    );
    expect(getLucideIconSet()).toBeNull();
  });

  it("was generated from the installed lucide-react-native", () => {
    // Unit tests run against a Lucide stub, so compare with the real package on disk.
    // After a Lucide upgrade run `node packages/app/scripts/generate-lucide-icon-names.mjs`.
    const require = createRequire(import.meta.url);
    const pkg = require.resolve("lucide-react-native/package.json");
    expect(LUCIDE_ICON_NAMES_VERSION).toBe(JSON.parse(readFileSync(pkg, "utf8")).version);
    expect(LUCIDE_ICON_NAMES.split(",").length).toBeGreaterThan(1000);
  });
});

describe("Icon", () => {
  beforeAll(async () => {
    await loadLucideIconSet();
  });

  it("renders a host Lucide icon with the requested presentation", () => {
    expect(Icon({ name: "Settings", size: 18, color: "#123456" })).toMatchObject({
      type: Settings,
      props: { size: 18, color: "#123456" },
    });
  });

  it("renders nothing for an unknown icon name", () => {
    expect(Icon({ name: "NotALucideIcon" })).toBeNull();
    expect(Icon({ name: "Icon" })).toBeNull();
    expect(Icon({ name: "createLucideIcon" })).toBeNull();
  });
});
