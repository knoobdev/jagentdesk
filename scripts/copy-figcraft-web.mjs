// Copies FigCraft's editor builds (packages/figcraft-web/dist: threaded, single, manifest.json,
// licences) into the app's web export as dist/figcraft-web/, after `expo export`. The desktop
// app packages that export and the daemon serves it, so the editor loads from the app bundle
// (plugins/figcraft/client/editor-wasm.ts) and nothing is downloaded at run time (ADR-0088).
//
// Without built wasm (no Rust toolchain on this machine) the export goes on without it and the
// editor uses the host's copy. JAGENTDESK_WEB_SKIP_FIGCRAFT=1 leaves it out on purpose (the
// hosted web app: Cloudflare Pages refuses files over 25 MiB).
import { cp, rm, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE = path.join(REPO, "packages", "figcraft-web", "dist");
const TARGET = path.join(REPO, "packages", "app", "dist", "figcraft-web");

async function main() {
  await rm(TARGET, { recursive: true, force: true });
  if (process.env.JAGENTDESK_WEB_SKIP_FIGCRAFT === "1") {
    console.log("FigCraft editor builds left out (JAGENTDESK_WEB_SKIP_FIGCRAFT=1)");
    return;
  }
  const manifest = await stat(path.join(SOURCE, "manifest.json")).catch(() => null);
  if (!manifest?.isFile()) {
    console.warn(
      "warning: packages/figcraft-web/dist has no build; run `npm run build:wasm --workspace=@jagentdesk/figcraft-web`",
    );
    return;
  }
  await cp(SOURCE, TARGET, { recursive: true });
  console.log(`FigCraft editor builds copied to ${path.relative(REPO, TARGET)}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
