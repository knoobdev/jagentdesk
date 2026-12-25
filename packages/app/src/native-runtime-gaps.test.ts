import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const REPO_ROOT = path.resolve(__dirname, "../../..");
const SOURCE_ROOTS = ["packages/app/src", "packages/plugin/src", "plugins"];
const SKIPPED_DIRECTORIES = new Set(["node_modules", "dist", "build"]);

function listSourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      return SKIPPED_DIRECTORIES.has(entry.name) ? [] : listSourceFiles(entryPath);
    }
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [entryPath] : [];
  });
}

const sources = SOURCE_ROOTS.flatMap((root) => listSourceFiles(path.join(REPO_ROOT, root)))
  // What only the browser build loads, and generated pages that run in a web view.
  .filter((file) => !/\.(web|gen)\.tsx?$/.test(file))
  .map((file) => ({ name: path.relative(REPO_ROOT, file), text: readFileSync(file, "utf8") }));

// Hermes, the phones' JavaScript engine, has only the older half of Intl.
const MISSING_INTL =
  /new Intl\.(RelativeTimeFormat|ListFormat|DisplayNames|PluralRules|Segmenter|DurationFormat|Locale)\b/g;

function uncheckedIntl({ name, text }: { name: string; text: string }): string[] {
  return Array.from(text.matchAll(MISSING_INTL), (match) => match[1])
    .filter((className) => !text.includes(`typeof Intl.${className}`))
    .map((className) => `${name}: ${className}`);
}

describe("what the phone apps do not have", () => {
  it("reads the whole app", () => {
    expect(sources.length).toBeGreaterThan(1_000);
  });

  // React Native dropped it, so spreading it gives an overlay no position at all on iOS and
  // Android. The browser build and the types still have it, so nothing else notices.
  it("uses StyleSheet.absoluteFill, never absoluteFillObject", () => {
    const violations = sources
      .filter(({ text }) => text.includes("absoluteFillObject"))
      .map(({ name }) => name);

    expect(violations).toEqual([]);
  });

  // `new` on one of these throws and takes the screen down. Check for it first
  // (`typeof Intl.Segmenter`) or word it without.
  it("does not count on an Intl class Hermes leaves out", () => {
    // Falls back to Monday in its own try/catch.
    expect(sources.flatMap(uncheckedIntl)).toEqual([
      "plugins/genui/shared/logic/explain-logic.ts: Locale",
    ]);
  });
});
