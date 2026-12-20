import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { fileOutline, findSymbol, getProjectIndex, renderProjectMap } from "./project-index.js";

describe("project index", () => {
  let root: string;

  beforeAll(() => {
    root = mkdtempSync(path.join(tmpdir(), "jad-project-index-"));
    mkdirSync(path.join(root, "src"));
    mkdirSync(path.join(root, "node_modules", "dep"), { recursive: true });
    writeFileSync(path.join(root, ".gitignore"), "node_modules/\n");
    writeFileSync(
      path.join(root, "src", "budget.ts"),
      "export const SHARE = 0.6;\nexport function handoffBudget(window: number) {\n  return window * SHARE;\n}\nfunction helper() {}\n",
    );
    writeFileSync(
      path.join(root, "src", "render.ts"),
      'import { handoffBudget } from "./budget.js";\nexport class Renderer {\n  run() { return handoffBudget(1); }\n}\n',
    );
    writeFileSync(path.join(root, "src", "render.test.ts"), 'import { Renderer } from "./render.js";\nconst unused = Renderer;\n');
    writeFileSync(path.join(root, "node_modules", "dep", "index.js"), "export function ignored() {}\n");
    execFileSync("git", ["init", "-q"], { cwd: root });
  });

  afterAll(() => rmSync(root, { recursive: true, force: true }));

  test("indexes tracked and untracked code, not ignored folders", async () => {
    const index = await getProjectIndex(root);
    expect([...index.files.keys()].toSorted()).toEqual(["src/budget.ts", "src/render.test.ts", "src/render.ts"]);
    expect(index.importedBy.get("src/budget.ts")).toBe(1);
  });

  test("finds a definition by exact name before partial matches", async () => {
    const index = await getProjectIndex(root);
    const [first] = findSymbol(index, "handoffBudget");
    expect(first).toMatchObject({ file: "src/budget.ts", line: 2, exported: true });
    expect(findSymbol(index, "render").map((row) => row.name)).toContain("Renderer");
  });

  test("outlines a file and maps the project inside the token budget", async () => {
    const index = await getProjectIndex(root);
    expect(fileOutline(index, "src/budget.ts")?.symbols.map((symbol) => symbol.name)).toEqual(["SHARE", "handoffBudget", "helper"]);
    const map = renderProjectMap(index, { maxTokens: 300 });
    expect(map).toContain("src/budget.ts (1): SHARE, handoffBudget");
    expect(map).not.toContain("render.test.ts (");
    expect(Math.ceil(map.length / 4)).toBeLessThanOrEqual(300);
  });

  test("re-reads only the file that changed", async () => {
    await getProjectIndex(root);
    writeFileSync(path.join(root, "src", "budget.ts"), "export function renamed() {}\n");
    const index = await getProjectIndex(root);
    expect(index.reread).toBe(1);
    expect(findSymbol(index, "renamed")[0]?.file).toBe("src/budget.ts");
  });
});
