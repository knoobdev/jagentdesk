import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { FileSecretStore } from "./database/secret-store.js";
import { removeRetiredFigcraftData } from "./retired-figcraft-data.js";

const homes: string[] = [];
afterEach(async () => {
  await Promise.all(homes.splice(0).map((home) => rm(home, { recursive: true, force: true })));
});

async function createHome(): Promise<string> {
  const home = await mkdtemp(path.join(os.tmpdir(), "jad-retired-figcraft-"));
  homes.push(home);
  return home;
}

function recordingLogger() {
  const lines: { level: "info" | "warn"; args: unknown[] }[] = [];
  return {
    lines,
    logger: {
      info: (...args: unknown[]) => lines.push({ level: "info", args }),
      warn: (...args: unknown[]) => lines.push({ level: "warn", args }),
    } as unknown as Parameters<typeof removeRetiredFigcraftData>[0]["logger"],
  };
}

const MESSAGE =
  "Removed FigCraft's stored Figma sign-ins and caches (feature removed, ADR-0091); designs and imported Figma copies stay on disk";

describe("removeRetiredFigcraftData (ADR-0091)", () => {
  it("deletes FigCraft's sign-ins and caches once, keeps designs and other built-ins' secrets, logs one line without values", async () => {
    const home = await createHome();
    const pluginsDir = path.join(home, "builtin-plugins");
    const root = path.join(pluginsDir, "figcraft");
    const secrets = new FileSecretStore(pluginsDir);
    await secrets.set("figcraft/figma/acc-1/live", '{"cookie":"figma-session-cookie-value"}');
    await secrets.set("figcraft/figma/acc-1/token", "figd_legacy-token-value");
    await secrets.set("signoz/conn-1/token", "signoz-token-value");
    await mkdir(path.join(root, "tmp", "a1b2"), { recursive: true });
    await mkdir(path.join(root, "font-store"), { recursive: true });
    await writeFile(path.join(root, "mcp-tools.json"), "{}");
    await mkdir(path.join(root, "figma", "files", ".staging", "KEY-1234"), { recursive: true });
    await mkdir(path.join(root, "figma", "files", "acc-1", "KEY"), { recursive: true });
    await writeFile(path.join(root, "figma", "files", "acc-1", "KEY", "meta.json"), "{}");
    await mkdir(path.join(root, "Designs"), { recursive: true });
    await writeFile(path.join(root, "Designs", "Home.figcraft"), "design-bytes");

    const first = recordingLogger();
    await expect(
      removeRetiredFigcraftData({ jagentdeskHome: home, logger: first.logger }),
    ).resolves.toEqual({ secrets: 2, caches: 4, keptFolder: root });
    expect(await secrets.get("figcraft/figma/acc-1/live")).toBeNull();
    expect(await secrets.get("figcraft/figma/acc-1/token")).toBeNull();
    expect(await secrets.get("signoz/conn-1/token")).toBe("signoz-token-value");
    for (const gone of ["tmp", "font-store", "mcp-tools.json", "figma/files/.staging"]) {
      expect(existsSync(path.join(root, gone))).toBe(false);
    }
    // User data the ADR keeps.
    expect(await readFile(path.join(root, "Designs", "Home.figcraft"), "utf8")).toBe(
      "design-bytes",
    );
    expect(existsSync(path.join(root, "figma", "files", "acc-1", "KEY", "meta.json"))).toBe(true);
    expect(first.lines).toEqual([
      {
        level: "info",
        args: [{ removedSecrets: 2, removedCaches: 4, keptFolder: root }, MESSAGE],
      },
    ]);
    const logged = JSON.stringify(first.lines);
    expect(logged).not.toContain("figma-session-cookie-value");
    expect(logged).not.toContain("figd_legacy-token-value");

    const second = recordingLogger();
    await expect(
      removeRetiredFigcraftData({ jagentdeskHome: home, logger: second.logger }),
    ).resolves.toEqual({ secrets: 0, caches: 0, keptFolder: null });
    expect(second.lines).toEqual([]);
  });

  it("does nothing and logs nothing for a home that never used FigCraft", async () => {
    const home = await createHome();
    const { lines, logger } = recordingLogger();
    await expect(removeRetiredFigcraftData({ jagentdeskHome: home, logger })).resolves.toEqual({
      secrets: 0,
      caches: 0,
      keptFolder: null,
    });
    expect(lines).toEqual([]);
    expect(existsSync(path.join(home, "builtin-plugins"))).toBe(false);
  });
});
