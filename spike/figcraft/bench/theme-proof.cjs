// Q4 proof: JAgentDesk theme colours into FigCraft's egui tokens through `figcraftSetTheme`.
// usage: node theme-proof.cjs <webDir> <doc.figcraft> <outPrefix>
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");

const [webDir, docPath, outPrefix] = process.argv.slice(2);
const MIME = { ".html": "text/html", ".js": "text/javascript", ".wasm": "application/wasm" };

// JAgentDesk's default dark palette (packages/app/src/styles/theme.ts, jagentdeskDarkColors) mapped
// onto FigCraft token names (figcraft_ui_egui::theme::tokens_with). The product reads these from the
// active theme at runtime; this proof pins the default dark one.
const jad = {
  surface0: "#181B1A",
  surface1: "#1E2120",
  surface2: "#272A29",
  surface3: "#434645",
  surfaceSidebar: "#141716",
  foreground: "#e6e8e7",
  foregroundMuted: "#A1A5A4",
  foregroundExtraMuted: "#717574",
  border: "#252B2A",
  borderAccent: "#2F3534",
  accent: "#20744A",
  accentBright: "#7ccba0",
  destructive: "#c64f43",
};
const darkTokens = {
  bg: jad.surface0,
  panel: jad.surfaceSidebar,
  canvas: jad.surface1,
  border: jad.border,
  border_strong: jad.borderAccent,
  text: jad.foreground,
  text_secondary: jad.foregroundMuted,
  text_tertiary: jad.foregroundExtraMuted,
  icon: jad.foreground,
  icon_secondary: jad.foregroundMuted,
  hover: jad.surface2,
  pressed: jad.surface3,
  field: jad.surface1,
  field_hover_border: jad.borderAccent,
  accent: jad.accent,
  accent_hover: jad.accentBright,
  accent_text: jad.accentBright,
  selected_row: "#20744A55",
  danger: jad.destructive,
  tab_bar: jad.surfaceSidebar,
  tab_active: jad.surface0,
  menu: jad.surface1,
  menu_text: jad.foreground,
  menu_hover: jad.surface2,
  menu_dim: jad.foregroundExtraMuted,
  focus: jad.accentBright,
};

(async () => {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    const file =
      url.pathname === "/doc.figcraft"
        ? docPath
        : path.join(webDir, url.pathname === "/" ? "index.html" : url.pathname);
    fs.readFile(file, (err, data) => {
      if (err) return res.writeHead(404).end();
      res.writeHead(200, {
        "Content-Type": MIME[path.extname(file)] ?? "application/octet-stream",
        "Cross-Origin-Opener-Policy": "same-origin",
        "Cross-Origin-Embedder-Policy": "require-corp",
      });
      res.end(data);
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const browser = await chromium.launch({
    headless: true,
    args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"],
  });
  const page = await browser.newPage({ viewport: { width: 1400, height: 860 } });
  await page.goto(`http://127.0.0.1:${server.address().port}/?webgl&threads=0`);
  await page.waitForFunction(() => window.__figcraftReady === true, null, { timeout: 120_000 });
  await page.evaluate(async () => {
    const bytes = new Uint8Array(await (await fetch("/doc.figcraft")).arrayBuffer());
    document
      .getElementById("figcraft_canvas")
      .dispatchEvent(
        new CustomEvent("figcraft:open", { detail: { name: "small.figcraft", bytes } }),
      );
  });
  await page.waitForTimeout(4000);
  await page.screenshot({ path: `${outPrefix}-figcraft-default.png` });
  const skipped = await page.evaluate(async (tokens) => {
    const b = await import("./figcraft-web.js");
    return b.figcraftSetTheme(JSON.stringify({ dark: true, light: {}, darkTokens: tokens }));
  }, darkTokens);
  // A bad colour and an unreadable text colour, to show what is refused.
  const refused = await page.evaluate(async (tokens) => {
    const b = await import("./figcraft-web.js");
    const r = b.figcraftSetTheme(
      JSON.stringify({
        dark: true,
        darkTokens: { ...tokens, text: "#202322", nope: "#fff", border: "red" },
      }),
    );
    b.figcraftSetTheme(JSON.stringify({ dark: true, darkTokens: tokens }));
    return r;
  }, darkTokens);
  await page.mouse.move(700, 430);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${outPrefix}-jagentdesk-dark.png` });
  console.log(
    JSON.stringify({ skipped: JSON.parse(skipped), refusedExample: JSON.parse(refused) }),
  );
  await browser.close();
  server.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
