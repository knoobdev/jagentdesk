import { execFile } from "node:child_process";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

/**
 * A model-free index of a workspace: top-level definitions per file and which files import which.
 * It answers "what is in this project", "where is X defined" and "what does this file contain"
 * in a few hundred tokens, where listing the tree or reading whole files costs tens of thousands.
 * Extraction is by regular expression (TypeScript/JavaScript, Go, Python); files are re-read only
 * when their size or mtime changed.
 */

const execFileAsync = promisify(execFile);
const CODE_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".go", ".py"]);
const SKIPPED = ["node_modules/", "/dist/", "/build/", ".min.js", "/vendor/", "/__snapshots__/"];
const MAX_FILE_BYTES = 1_500_000;
const READ_CONCURRENCY = 32;

const TS_DEFINITION =
  /^(export\s+(?:default\s+)?)?(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?(function\*?|class|interface|type|enum|const|let|var)\s+([A-Za-z_$][\w$]*)/;
const GO_DEFINITION = /^(?:func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)\s*\(|type\s+([A-Za-z_]\w*)\s)/;
const PY_DEFINITION = /^(?:async\s+)?(def|class)\s+([A-Za-z_]\w*)/;
const IMPORT_SPECIFIER =
  /(?:import|export)\s[^;'"]*?from\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)|require\(\s*['"]([^'"]+)['"]\s*\)/g;

export interface IndexedSymbol {
  name: string;
  kind: string;
  line: number;
  signature: string;
  exported: boolean;
}

interface IndexedFile {
  size: number;
  mtimeMs: number;
  lines: number;
  symbols: IndexedSymbol[];
  imports: string[];
}

export interface ProjectIndex {
  root: string;
  trackedFiles: number;
  files: Map<string, IndexedFile>;
  /** How many indexed files import each file. */
  importedBy: Map<string, number>;
  builtMs: number;
  reread: number;
}

const cache = new Map<string, ProjectIndex>();

export function estimateIndexTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

function isTest(file: string): boolean {
  return /\.(test|spec)\.|\/__tests__\/|\/test-utils\/|\/test-stubs\/|_test\.go$|\/e2e\//.test(file);
}

function extract(file: string, text: string): { symbols: IndexedSymbol[]; imports: string[] } {
  const extension = path.extname(file);
  const symbols: IndexedSymbol[] = [];
  const rows = text.split("\n");
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index]!;
    if (row.length === 0 || row[0] === " " || row[0] === "\t") continue;
    let found: { name: string; kind: string; exported: boolean } | null = null;
    if (extension === ".go") {
      const match = GO_DEFINITION.exec(row);
      const name = match?.[1] ?? match?.[2];
      if (name) found = { name, kind: match?.[1] ? "func" : "type", exported: /^[A-Z]/.test(name) };
    } else if (extension === ".py") {
      const match = PY_DEFINITION.exec(row);
      if (match) found = { name: match[2]!, kind: match[1]!, exported: !match[2]!.startsWith("_") };
    } else {
      const match = TS_DEFINITION.exec(row);
      if (match) found = { name: match[3]!, kind: match[2]!, exported: Boolean(match[1]) };
    }
    if (found) {
      symbols.push({ ...found, line: index + 1, signature: row.trim().slice(0, 140) });
    }
  }
  const imports: string[] = [];
  if (extension !== ".go" && extension !== ".py") {
    for (const match of text.matchAll(IMPORT_SPECIFIER)) {
      const specifier = match[1] ?? match[2] ?? match[3];
      if (specifier?.startsWith(".")) imports.push(specifier);
    }
  }
  return { symbols, imports };
}

function resolveImport(specifier: string, importer: string, known: Set<string>): string | null {
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(importer), specifier));
  const stem = base.replace(/\.(js|jsx|mjs|cjs)$/, "");
  const candidates = [base, `${stem}.ts`, `${stem}.tsx`, `${base}.ts`, `${base}.tsx`, `${stem}.js`];
  candidates.push(`${base}/index.ts`, `${base}/index.tsx`, `${base}/index.js`);
  return candidates.find((candidate) => known.has(candidate)) ?? null;
}

async function listTrackedFiles(root: string): Promise<string[]> {
  const { stdout } = await execFileAsync(
    "git",
    ["-C", root, "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
    { maxBuffer: 256 * 1024 * 1024 },
  );
  return stdout.split("\0").filter(Boolean);
}

/** Builds or refreshes the index of `root`. Only files whose size or mtime changed are re-read. */
export async function getProjectIndex(root: string): Promise<ProjectIndex> {
  const started = performance.now();
  const tracked = await listTrackedFiles(root);
  const code = tracked.filter(
    (file) =>
      CODE_EXTENSIONS.has(path.extname(file)) && !SKIPPED.some((part) => `/${file}`.includes(part)),
  );
  const previous = cache.get(root);
  const files = new Map<string, IndexedFile>();
  let reread = 0;
  let cursor = 0;
  const worker = async () => {
    for (;;) {
      const file = code[cursor];
      cursor += 1;
      if (file === undefined) return;
      const info = await stat(path.join(root, file)).catch(() => null);
      if (!info || !info.isFile() || info.size > MAX_FILE_BYTES) continue;
      const known = previous?.files.get(file);
      if (known && known.size === info.size && known.mtimeMs === info.mtimeMs) {
        files.set(file, known);
        continue;
      }
      const text = await readFile(path.join(root, file), "utf8").catch(() => null);
      if (text === null) continue;
      reread += 1;
      files.set(file, {
        size: info.size,
        mtimeMs: info.mtimeMs,
        lines: text.split("\n").length,
        ...extract(file, text),
      });
    }
  };
  await Promise.all(Array.from({ length: READ_CONCURRENCY }, worker));
  const known = new Set(files.keys());
  const importedBy = new Map<string, number>();
  for (const [file, entry] of files) {
    const targets = new Set<string>();
    for (const specifier of entry.imports) {
      const target = resolveImport(specifier, file, known);
      if (target && target !== file) targets.add(target);
    }
    for (const target of targets) importedBy.set(target, (importedBy.get(target) ?? 0) + 1);
  }
  const index: ProjectIndex = {
    root,
    trackedFiles: tracked.length,
    files,
    importedBy,
    builtMs: Math.round(performance.now() - started),
    reread,
  };
  cache.set(root, index);
  return index;
}

/** A brief of the project that fits `maxTokens`: size, top folders and the most imported files. */
export function renderProjectMap(
  index: ProjectIndex,
  options: { maxTokens?: number; under?: string } = {},
): string {
  const budget = options.maxTokens ?? 1500;
  const under = options.under ? options.under.replace(/\/+$/, "") + "/" : "";
  const entries = [...index.files].filter(([file]) => file.startsWith(under));
  const folders = new Map<string, number>();
  for (const [file] of entries) {
    const rest = file.slice(under.length).split("/");
    const folder = rest.length > 1 ? rest.slice(0, under ? 1 : 2).join("/") : ".";
    folders.set(folder, (folders.get(folder) ?? 0) + 1);
  }
  const lines = [
    `Project index of ${under || "the workspace"}: ${entries.length} code files` +
      ` (${index.trackedFiles} files tracked in all). Use find_symbol and file_outline before reading files.`,
    "",
    "Folders by code files:",
    ...[...folders]
      .toSorted((a, b) => b[1] - a[1])
      .slice(0, 14)
      .map(([folder, count]) => `- ${under}${folder}: ${count}`),
    "",
    "Most imported files (importers) and what they export:",
  ];
  const ranked = entries
    .filter(([file]) => !isTest(file))
    .toSorted((a, b) => (index.importedBy.get(b[0]) ?? 0) - (index.importedBy.get(a[0]) ?? 0));
  for (const [file, entry] of ranked) {
    const exported = entry.symbols.filter((symbol) => symbol.exported).map((symbol) => symbol.name);
    const shown = exported.slice(0, 8).join(", ") + (exported.length > 8 ? `, +${exported.length - 8}` : "");
    const row = `- ${file} (${index.importedBy.get(file) ?? 0}): ${shown || "no exports"}`;
    if (estimateIndexTokens([...lines, row].join("\n")) > budget) break;
    lines.push(row);
  }
  return lines.join("\n");
}

/** Where a symbol is defined: exact name first, then names that contain it. */
export function findSymbol(
  index: ProjectIndex,
  name: string,
  limit = 10,
): Array<IndexedSymbol & { file: string }> {
  const exact: Array<IndexedSymbol & { file: string }> = [];
  const partial: Array<IndexedSymbol & { file: string }> = [];
  const lowered = name.toLowerCase();
  for (const [file, entry] of index.files) {
    for (const symbol of entry.symbols) {
      if (symbol.name === name) exact.push({ ...symbol, file });
      else if (symbol.name.toLowerCase().includes(lowered)) partial.push({ ...symbol, file });
    }
  }
  const rank = (row: { file: string; exported: boolean }) =>
    (isTest(row.file) ? 2 : 0) + (row.exported ? 0 : 1);
  return [...exact.toSorted((a, b) => rank(a) - rank(b)), ...partial.toSorted((a, b) => rank(a) - rank(b))].slice(
    0,
    limit,
  );
}

/** The top-level definitions of one file with their lines. */
export function fileOutline(index: ProjectIndex, file: string): IndexedFile | null {
  return index.files.get(file.replace(/^\.\//, "")) ?? null;
}
