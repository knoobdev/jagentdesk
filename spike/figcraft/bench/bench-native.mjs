// Native addon path: open → save .figcraft → render every page (PNG), in one process.
// usage: node bench-native.mjs <addon.node> <in.json> <outDir> [scale=0.5]
import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";
const [addon, input, outDir, scaleArg] = process.argv.slice(2);
const scale = Number(scaleArg ?? 0.5);
const m = createRequire(import.meta.url)(addon);
const t = () => performance.now();
const r = {};
let t0 = t();
const doc = m.openRestJson(input);
r.openJsonMs = t() - t0;
t0 = t();
r.figcraftBytes = doc.saveFigcraft(`${outDir}/native.figcraft`);
r.saveMs = t() - t0;
r.convertMs = r.openJsonMs + r.saveMs;
const pages = doc.pages();
t0 = t();
for (const p of pages)
  writeFileSync(`${outDir}/native-p${p.index}.png`, doc.renderPage(p.index, scale));
r.renderAllMs = t() - t0;
t0 = t();
const fc = m.openRestJson(`${outDir}/native.figcraft`);
r.openFigcraftMs = t() - t0;
t0 = t();
r.applyResult = fc
  .applyCommands(
    JSON.stringify([
      {
        command: "node.create",
        params: { type: "rectangle", x: 0, y: 0, width: 100, height: 100, name: "agent rect" },
      },
    ]),
  )
  .slice(0, 120);
r.applyMs = t() - t0;
r.pages = pages.length;
r.maxRssMB = Math.round(process.resourceUsage().maxRSS / 1024);
console.log(JSON.stringify(r));
