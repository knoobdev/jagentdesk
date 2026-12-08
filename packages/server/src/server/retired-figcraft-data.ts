import { promises as fs } from "node:fs";
import path from "node:path";
import type pino from "pino";
import { FileSecretStore } from "./database/secret-store.js";

// ADR-0091 removed FigCraft. Its Figma sign-ins (figma.com session cookies and the sync channel
// address) sat in the built-in plugins' shared secret store under `figcraft/` keys, and its caches
// under $JAGENTDESK_HOME/builtin-plugins/figcraft, with nothing left to read them, so the daemon
// deletes them at start. Design files (`Designs/`) and imported Figma copies (`figma/files/`) stay:
// the ADR keeps user data, and the first start after the upgrade logs where they are. Remove this
// module after 2027-06-07.
const SECRET_PREFIX = "figcraft/";
const RETIRED_ENTRIES = [
  "tmp",
  "font-store",
  "mcp-tools.json",
  path.join("figma", "files", ".staging"),
] as const;
/** Written once the folder has been reported, so the kept-folder line is logged once. */
const NOTICE_MARKER = ".removed-adr-0091";

async function exists(target: string): Promise<boolean> {
  try {
    await fs.lstat(target);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

export interface RetiredFigcraftCleanup {
  secrets: number;
  caches: number;
  /** FigCraft's folder when it is still on disk and this start reported it. */
  keptFolder: string | null;
}

/**
 * Deletes FigCraft's stored Figma sign-ins and its caches; logs one line (never a secret value)
 * when it removed something or first finds the folder holding the kept designs.
 */
export async function removeRetiredFigcraftData(options: {
  jagentdeskHome: string;
  logger: Pick<pino.Logger, "info" | "warn">;
}): Promise<RetiredFigcraftCleanup> {
  const pluginsDir = path.join(options.jagentdeskHome, "builtin-plugins");
  const root = path.join(pluginsDir, "figcraft");
  const result: RetiredFigcraftCleanup = { secrets: 0, caches: 0, keptFolder: null };
  try {
    result.secrets = await new FileSecretStore(pluginsDir).deleteByPrefix(SECRET_PREFIX);
    for (const entry of RETIRED_ENTRIES) {
      const target = path.join(root, entry);
      if (!(await exists(target))) continue;
      // lstat + rm without following links: a symlinked entry loses only the link.
      await fs.rm(target, { recursive: true, force: true });
      result.caches += 1;
    }
    const marker = path.join(root, NOTICE_MARKER);
    if ((await exists(root)) && !(await exists(marker))) {
      await fs.writeFile(marker, "");
      result.keptFolder = root;
    }
  } catch (error) {
    // Never block daemon start on this cleanup; the next start retries.
    options.logger.warn(
      { code: (error as NodeJS.ErrnoException).code },
      "Could not remove FigCraft's stored Figma sign-ins and caches (feature removed, ADR-0091)",
    );
    return result;
  }
  if (result.secrets > 0 || result.caches > 0 || result.keptFolder) {
    options.logger.info(
      {
        removedSecrets: result.secrets,
        removedCaches: result.caches,
        ...(result.keptFolder ? { keptFolder: result.keptFolder } : {}),
      },
      "Removed FigCraft's stored Figma sign-ins and caches (feature removed, ADR-0091); designs and imported Figma copies stay on disk",
    );
  }
  return result;
}
