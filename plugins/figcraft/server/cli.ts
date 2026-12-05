import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { execCommand } from "../../../packages/server/src/server/plugins/builtin/host-api.js";

// One-shot `figcraft-cli` runs (docs/cli.md in the FigCraft repo). Every run is confined with
// `--automation-read-root` / `--automation-write-root`: it may read the source file's folder and
// write only a private temp folder, so a file never makes the CLI touch the rest of the disk.

const RUN_TIMEOUT_MS = 120_000;
/** `renderPages` loads the file once and draws every page: more time per page. */
const RENDER_PAGES_TIMEOUT_PER_PAGE_MS = 30_000;
const RENDER_PAGES_MAX_TIMEOUT_MS = 15 * 60_000;
/** How often `renderPages` looks for the next finished picture. */
const RENDER_POLL_MS = 100;

export class FigcraftCliError extends Error {
  constructor(
    message: string,
    readonly code: "render_failed" | "empty_page" | "invalid_input",
  ) {
    super(message);
    this.name = "FigcraftCliError";
  }
}

export interface FigcraftInfoPage {
  id: number;
  name: string;
  nodes: number;
}

export interface FigcraftInfo {
  name: string;
  pages: FigcraftInfoPage[];
  notes: string[];
}

export class FigcraftCli {
  constructor(
    private readonly binary: () => string | null,
    private readonly tmpRoot: string,
  ) {}

  private bin(): string {
    const binary = this.binary();
    if (!binary) throw new Error("FigCraft is not installed on this host.");
    return binary;
  }

  private async withTemp<T>(run: (dir: string) => Promise<T>): Promise<T> {
    const dir = path.join(this.tmpRoot, randomBytes(8).toString("hex"));
    await mkdir(dir, { recursive: true });
    try {
      return await run(dir);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  private async exec(
    args: string[],
    readRoots: string[],
    writeRoot: string,
    timeout = RUN_TIMEOUT_MS,
  ) {
    const confine = [
      ...readRoots.flatMap((root) => ["--automation-read-root", root]),
      "--automation-write-root",
      writeRoot,
    ];
    try {
      return await execCommand(this.bin(), [...args, ...confine], {
        timeout,
        maxBuffer: 64 * 1024 * 1024,
        envMode: "internal",
      });
    } catch (error) {
      const stderr =
        typeof error === "object" && error && "stderr" in error
          ? String((error as { stderr: unknown }).stderr)
          : "";
      const message = (stderr || (error instanceof Error ? error.message : String(error))).trim();
      if (/page is empty/.test(message))
        throw new FigcraftCliError("The page is empty.", "empty_page");
      throw new FigcraftCliError(message.replace(/^error:\s*/, ""), "render_failed");
    }
  }

  async info(file: string): Promise<FigcraftInfo> {
    return this.withTemp(async (tmp) => {
      const { stdout } = await this.exec(["info", file, "--json"], [path.dirname(file)], tmp);
      const parsed = JSON.parse(stdout) as {
        name?: string;
        pages?: { id: number; name: string; nodes: number }[];
        notes?: string[];
      };
      return {
        name: parsed.name ?? path.basename(file),
        pages: (parsed.pages ?? []).map((page) => ({
          id: page.id,
          name: page.name,
          nodes: page.nodes,
        })),
        notes: parsed.notes ?? [],
      };
    });
  }

  async render(file: string, options: { page?: string | null; scale: number }): Promise<Buffer> {
    const scale = Math.min(Math.max(options.scale, 0.1), 4);
    return this.withTemp(async (tmp) => {
      const out = path.join(tmp, "page.png");
      await this.exec(
        [
          "render",
          file,
          "-o",
          out,
          "--scale",
          String(scale),
          ...(options.page ? ["--page", options.page] : []),
        ],
        [path.dirname(file)],
        tmp,
      );
      return readFile(out);
    });
  }

  /**
   * PNG previews of several pages from one `figcraft-cli run` (spec 48.2c): the file is read
   * once, then `page.select` + `file.export` per page. `run` prints its results only at the end,
   * so each picture is handed to `onPage` as soon as the next one appears (or the run ends).
   * Pages the run did not draw (a step failed and rolled back) come back in the result.
   */
  async renderPages(
    file: string,
    pages: { index: number; name: string }[],
    scale: number,
    onPage: (page: { index: number; name: string }, png: Buffer) => void,
  ): Promise<{ index: number; name: string }[]> {
    if (pages.length === 0) return [];
    const clamped = Math.min(Math.max(scale, 0.1), 4);
    return this.withTemp(async (tmp) => {
      const out = (position: number) => path.join(tmp, `page-${position}.png`);
      const script = path.join(tmp, "previews.json");
      await writeFile(
        script,
        JSON.stringify(
          pages.flatMap((page, position) => [
            { command: "page.select", params: { index: page.index } },
            {
              command: "file.export",
              params: { format: "png", scale: clamped, path: out(position) },
            },
          ]),
        ),
      );
      let next = 0;
      const deliver = async (finished: boolean) => {
        // A picture is complete once the next one exists, or when the run is over.
        const complete = (position: number) =>
          existsSync(out(position)) && (finished || existsSync(out(position + 1)));
        while (next < pages.length && complete(next)) {
          const position = next++;
          onPage(pages[position], await readFile(out(position)));
        }
      };
      let polling = Promise.resolve();
      const timer = setInterval(() => {
        polling = polling.then(() => deliver(false)).catch(() => undefined);
      }, RENDER_POLL_MS);
      try {
        await this.exec(
          ["run", script, "--in", file],
          [tmp, path.dirname(file)],
          tmp,
          Math.min(
            RUN_TIMEOUT_MS + pages.length * RENDER_PAGES_TIMEOUT_PER_PAGE_MS,
            RENDER_PAGES_MAX_TIMEOUT_MS,
          ),
        ).catch(() => undefined);
      } finally {
        clearInterval(timer);
        await polling;
      }
      await deliver(true);
      return pages.slice(next);
    });
  }

  /** Converts by extension (`.json` REST file → `.figcraft`, `.figcraft` → FigCraft `.json`). */
  async convert(
    input: string,
    output: string,
    readRoots: string[] = [],
    timeout = RUN_TIMEOUT_MS,
  ): Promise<string[]> {
    const { stderr } = await this.exec(
      ["convert", input, output],
      [path.dirname(input), ...readRoots],
      path.dirname(output),
      timeout,
    );
    return noteLines(stderr);
  }

  async export(file: string, format: string): Promise<{ name: string; bytes: Buffer }> {
    if (!["fig", "png", "svg", "pdf"].includes(format))
      throw new FigcraftCliError(`Unsupported export format ${format}.`, "invalid_input");
    return this.withTemp(async (tmp) => {
      const name = `${path.basename(file).replace(/\.[^.]+$/, "")}.${format}`;
      const out = path.join(tmp, name);
      await this.exec(["export", file, "-o", out, "--format", format], [path.dirname(file)], tmp);
      return { name, bytes: await readFile(out) };
    });
  }

  /** A new empty document (one page), written to `output`. */
  async createEmpty(output: string): Promise<void> {
    await this.withTemp(async (tmp) => {
      const script = path.join(tmp, "new.json");
      await writeFile(script, "[]");
      await this.exec(["run", script, "--out", output], [tmp], path.dirname(output));
    });
  }

  /**
   * The document's bytes with page `index` as its current page, so the editor opens on it
   * (`page.select` in a script; the saved file keeps `current_page`). `file` is not changed.
   */
  async withCurrentPage(file: string, index: number): Promise<Buffer> {
    return this.withTemp(async (tmp) => {
      const script = path.join(tmp, "page.json");
      const out = path.join(tmp, `page${path.extname(file) || ".figcraft"}`);
      await writeFile(script, JSON.stringify([{ command: "page.select", params: { index } }]));
      await this.exec(["run", script, "--in", file, "--out", out], [tmp, path.dirname(file)], tmp);
      return readFile(out);
    });
  }

  /** The document as FigCraft JSON (for Save to Figma's diff). */
  async toJson(file: string): Promise<FigcraftDocumentJson> {
    return this.withTemp(async (tmp) => {
      const out = path.join(tmp, "doc.json");
      await this.convert(file, out);
      return JSON.parse(await readFile(out, "utf8")) as FigcraftDocumentJson;
    });
  }
}

export interface FigcraftDocumentNode {
  id: number;
  type: string;
  name?: string;
  parent?: number;
  children?: number[];
  [key: string]: unknown;
}

export interface FigcraftDocumentJson {
  format: string;
  name?: string;
  next_id?: number;
  pages: number[];
  nodes: Record<string, FigcraftDocumentNode>;
}

function noteLines(stderr: string): string[] {
  return stderr
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("note:"))
    .map((line) => line.slice("note:".length).trim());
}
