import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";

import { compileDirectoryPlugin } from "./compiler.js";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../..");

describe("vendored genui plugin", () => {
  test("compiles server and client bundles against the JAgentDesk SDK", async () => {
    const bundles = await compileDirectoryPlugin(
      path.join(REPO_ROOT, "plugins", "genui"),
      "0.14.0",
      "genui",
    );
    expect(bundles.manifest.id).toBe("genui");
    // Every compiled entry bundle must be non-empty JavaScript.
    for (const [entry, bundle] of Object.entries(bundles)) {
      if (entry === "manifest") continue;
      expect(typeof bundle, `bundle ${entry}`).toBe("string");
      expect((bundle as string).length, `bundle ${entry}`).toBeGreaterThan(0);
    }
  });
});
