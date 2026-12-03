import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { en } from "@/i18n/resources/en";
import { THEME_TO_UNISTYLES } from "@/styles/theme";

// ADR-0084 / A38.9: one shell for every theme, and no raw i18n key (such as `bots.title`, which
// is not a key) on screen in any of them. The shell's structure is the same in every theme, so
// the strings it can show are the translation keys its code passes to `t()`; each must resolve.

const SRC = path.resolve(__dirname, "../..");

// The sidebar, the phone drawer and top bar, and everything they render.
const SHELL_DIRECTORIES = ["components/gumloop-shell", "components/sidebar"];
const SHELL_FILE_PREFIXES = [
  "bots/sidebar-",
  "usage/sidebar-item",
  "host-stats/sidebar-row",
  "notification-feed/host-button",
  "desktop/browser/live-tabs/host-button",
  "components/sidebar-workspace-list",
  "components/hosts/host-picker",
  "plugins/sidebar-",
];

function sourceFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const file = path.join(directory, name);
    if (statSync(file).isDirectory()) return sourceFiles(file);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [file] : [];
  });
}

function shellFiles(): string[] {
  const all = sourceFiles(SRC);
  const fromDirectories = SHELL_DIRECTORIES.flatMap((dir) => sourceFiles(path.join(SRC, dir)));
  const fromPrefixes = all.filter((file) =>
    SHELL_FILE_PREFIXES.some((prefix) => path.relative(SRC, file).startsWith(prefix)),
  );
  return [...new Set([...fromDirectories, ...fromPrefixes])];
}

function resolve(key: string): unknown {
  let node: unknown = en;
  for (const part of key.split(".")) {
    if (typeof node !== "object" || node === null) return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return node;
}

function resolves(key: string): boolean {
  if (typeof resolve(key) === "string") return true;
  // i18next plurals and contexts: `key_one` / `key_other`, `key_mr`.
  const parent = key.split(".").slice(0, -1).join(".");
  const leaf = key.split(".").at(-1) ?? "";
  const siblings = parent ? resolve(parent) : en;
  return (
    typeof siblings === "object" &&
    siblings !== null &&
    Object.entries(siblings).some(
      ([name, value]) => name.startsWith(`${leaf}_`) && typeof value === "string",
    )
  );
}

const KEY_CALL = /\bt\(\s*["'`]([A-Za-z][\w-]*(?:\.[\w-]+)+)["'`]/g;

describe("shell strings (ADR-0084)", () => {
  it("covers the files the shell renders", () => {
    const files = shellFiles().map((file) => path.relative(SRC, file));
    for (const required of [
      "components/gumloop-shell/sidebar.tsx",
      "components/gumloop-shell/drawer.tsx",
      "components/gumloop-shell/compact-header.tsx",
      "components/sidebar/use-app-nav.ts",
    ]) {
      expect(existsSync(path.join(SRC, required)), required).toBe(true);
      expect(files).toContain(required);
    }
  });

  it("passes only keys that exist to t(), so no raw key shows in any theme", () => {
    const missing: string[] = [];
    let checked = 0;
    for (const file of shellFiles()) {
      const source = readFileSync(file, "utf8");
      for (const match of source.matchAll(KEY_CALL)) {
        checked += 1;
        if (!resolves(match[1])) missing.push(`${path.relative(SRC, file)}: ${match[1]}`);
      }
    }
    expect(checked).toBeGreaterThan(20);
    expect(missing).toEqual([]);
  });

  it("names the Bots section with a real key", () => {
    expect(resolve("bots.title")).toBeUndefined();
    expect(resolve("bots.jad.title")).toBe("Bots");
    const nav = readFileSync(path.join(SRC, "components/sidebar/use-app-nav.ts"), "utf8");
    expect(nav).not.toContain('t("bots.title")');
  });

  it("has no theme-keyed shell switch left", () => {
    // Eight selectable themes plus pureBlack; every one maps to a Unistyles theme of the shell.
    expect(Object.keys(THEME_TO_UNISTYLES)).toEqual(
      expect.arrayContaining([
        "gumloop",
        "gumloopDark",
        "light",
        "dark",
        "zinc",
        "midnight",
        "claude",
        "ghostty",
      ]),
    );
    const offenders = sourceFiles(SRC)
      .concat(
        sourceFiles(path.resolve(SRC, "../../../plugins")).filter((f) => f.includes("/client/")),
      )
      .filter((file) =>
        /useIsGumloopTheme|components\/left-sidebar/.test(readFileSync(file, "utf8")),
      )
      .map((file) => path.relative(SRC, file));
    expect(offenders).toEqual([]);
  });
});
