import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  bundleEntry,
  editorDocument,
  readSave,
  rewriteImports,
  saveAsPath,
  waitForDocument,
  withControl,
} from "./editor-page";
import { designContextLine, findFigcraftAgent, FIGCRAFT_AGENT_LABEL } from "./chat-model";

// The embedded editor page (spec 48.2) against FigCraft v0.19.0's real index.html: the page runs
// in page-host mode with confirmed saves, loads only blob URLs, and keeps nothing relative.

const indexHtml = readFileSync(
  path.join(__dirname, "__fixtures__", "figcraft-web-0.19.0-index.html"),
  "utf8",
);

describe("editor page", () => {
  it("finds the glue and the wasm in the build's index.html", () => {
    expect(bundleEntry(indexHtml)).toEqual({
      glue: "figcraft-web-d08f41217c807e3b.js",
      wasm: "figcraft-web-d08f41217c807e3b_bg.wasm",
    });
  });

  it("rewrites the glue's relative imports to blob URLs", () => {
    const glue =
      "import { egui_text_agent_session } from './snippets/eframe-d31a8450ea12dfc1/inline0.js'\nconst x = 1;";
    expect(
      rewriteImports(glue, { "snippets/eframe-d31a8450ea12dfc1/inline0.js": "blob:app/1" }),
    ).toBe("import { egui_text_agent_session } from 'blob:app/1'\nconst x = 1;");
  });

  it("builds a page-host document with managed saves and no relative loads", () => {
    const html = editorDocument({
      indexHtml,
      glueUrl: "blob:app/glue",
      wasmUrl: "blob:app/wasm",
      dark: true,
    });
    expect(html).toContain(
      '<canvas id="figcraft_canvas" data-host="page" data-save="managed"></canvas>',
    );
    expect(html).toContain('import init, * as bindings from "blob:app/glue";');
    expect(html).toContain('init({ module_or_path: "blob:app/wasm" })');
    expect(html).toContain('<meta name="color-scheme" content="dark">');
    expect(html).not.toMatch(/'\.\/figcraft-web/);
    expect(html).not.toContain("modulepreload");
  });

  it("answers ?control from the glue's location.search getter (a srcdoc page has no query)", () => {
    const glue = [
      "__wbg_search_31c06ba77ebf51f4: function() { return handleError(function (arg0, arg1) {",
      "    const ret = getObject(arg1).search;",
      "    const ptr1 = passStringToWasm0(ret, wasm.__wbindgen_malloc);",
    ].join("\n");
    const patched = withControl(glue);
    expect(patched).not.toContain("const ret = getObject(arg1).search;");
    const getter = /const ret = (\(\(target\)[^;]*\));/.exec(patched)?.[1] ?? "";
    const getObject = (value: unknown) => value;
    const run = (target: unknown) =>
      new Function("getObject", "arg1", `return ${getter};`)(getObject, target);
    expect(run(globalThis.location ?? { search: "" })).toBe(globalThis.location ? "?control" : "");
    expect(run({ search: "?q=1" })).toBe("?q=1");
    expect(withControl("const unrelated = 1;")).toBe("const unrelated = 1;");
  });

  it("waits until FigCraft reports a document (the home screen answers with an error)", async () => {
    let calls = 0;
    const win = {
      figcraft: {
        request: async () => {
          calls += 1;
          if (calls < 3) throw new Error("no document");
          return {
            name: "Big file",
            pages: [
              { id: 1, name: "Cover" },
              { id: 9, name: "Flows" },
            ],
          };
        },
        execute: async () => null,
      },
    } as unknown as Window;
    const opened = await waitForDocument(win, {
      timeoutMs: 5_000,
      isCancelled: () => false,
      intervalMs: 1,
    });
    expect(opened?.pages?.map((page) => page.name)).toEqual(["Cover", "Flows"]);
    expect(calls).toBe(3);
    const none = await waitForDocument({} as Window, {
      timeoutMs: 20,
      isCancelled: () => false,
      intervalMs: 1,
    });
    expect(none).toBeNull();
  });

  it("reads a document save (with id) and an export (without)", () => {
    const bytes = new Uint8Array([1, 2, 3]).buffer;
    expect(readSave({ name: "a.figcraft", bytes, id: "save-1", saveAs: false })).toEqual({
      name: "a.figcraft",
      bytes: new Uint8Array([1, 2, 3]),
      id: "save-1",
      saveAs: false,
    });
    expect(readSave({ name: "a.png", bytes })?.id).toBeNull();
    expect(readSave({ name: "a.png" })).toBeNull();
  });

  it("puts a Save As beside the open design and only as a design file", () => {
    expect(saveAsPath("/work/designs/Home.figcraft", "Home copy.figcraft")).toBe(
      "/work/designs/Home copy.figcraft",
    );
    expect(saveAsPath("/work/designs/Home.figcraft", "../escape.figcraft")).toBe(
      "/work/designs/..-escape.figcraft",
    );
    expect(saveAsPath("/work/designs/Home.figcraft", "Home.png")).toBeNull();
  });
});

// JAgentDesk's own builds (packages/figcraft-web) write a Trunk-shaped index.html.
const jadIndexHtml = readFileSync(
  path.join(__dirname, "__fixtures__", "figcraft-web-jad-index.html"),
  "utf8",
);

describe("editor page with JAgentDesk's builds", () => {
  const urls = { glueUrl: "blob:glue", wasmUrl: "blob:wasm" };

  it("finds the glue and the wasm and builds a page-host document", () => {
    expect(bundleEntry(jadIndexHtml)).toEqual({
      glue: "figcraft-web.js",
      wasm: "figcraft-web_bg.wasm",
    });
    const html = editorDocument({ indexHtml: jadIndexHtml, ...urls, dark: false });
    expect(html).toContain('data-host="page" data-save="managed"');
    expect(html).not.toContain("./figcraft-web");
    // The single-thread build starts no pool.
    expect(html).toContain("const threads = null;");
  });

  it("starts the threaded build's pool and applies the theme before the first frame", () => {
    const theme = { dark: true, light: {}, darkTokens: { bg: "#181b1a" } };
    const html = editorDocument({
      indexHtml: jadIndexHtml,
      ...urls,
      dark: true,
      threads: { pool: 9, bands: 7 },
      theme,
    });
    expect(html).toContain("initThreadPool(threads.pool)");
    expect(html).toContain('"pool":9');
    expect(html).toContain("figcraftThreadsReady(threads.bands)");
    expect(html.indexOf("figcraftSetTheme")).toBeLessThan(html.indexOf("TrunkApplicationStarted"));
    expect(html).toContain('"bg":"#181b1a"');
  });

  it("keeps a theme value from closing the loader script", () => {
    const theme = {
      dark: false,
      light: { bg: "</script><script>alert(1)</script>" },
      darkTokens: {},
    };
    const html = editorDocument({ indexHtml: jadIndexHtml, ...urls, dark: false, theme });
    expect(html).not.toContain("</script><script>alert(1)");
  });
});

describe("FigCraft agent", () => {
  it("names the open design and its Figma file in the hidden context", () => {
    expect(
      designContextLine({ path: "/w/Home.figcraft", name: "Home", figmaFileKey: "Key123" }),
    ).toContain('"Home" at /w/Home.figcraft · working copy of Figma file Key123');
  });

  it("finds the screen's most recent agent and skips archived ones", () => {
    const at = (ms: number) => new Date(ms);
    const agents = [
      { id: "a", title: null, lastActivityAt: at(1), labels: { [FIGCRAFT_AGENT_LABEL]: "screen" } },
      {
        id: "b",
        title: null,
        lastActivityAt: at(3),
        archivedAt: at(4),
        labels: { [FIGCRAFT_AGENT_LABEL]: "screen" },
      },
      { id: "c", title: null, lastActivityAt: at(2), labels: { [FIGCRAFT_AGENT_LABEL]: "screen" } },
      { id: "d", title: null, lastActivityAt: at(9), labels: {} },
    ];
    expect(findFigcraftAgent(agents)?.id).toBe("c");
  });
});
