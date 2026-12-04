import { cancelledError, FigmaError, type FigmaRestClient } from "./rest.js";
import type { FigmaRestFile, FigmaRestNode } from "./save-plan.js";

// Opening a Figma file page by page (spec 48.2c). `GET /v1/files/{key}` without limits answers
// `400 Request too large` for big files, so it is never called: `?depth=1` gives the name, version
// and pages, then each page comes from `/nodes?ids=<pageId>`. A page that is still too large is
// fetched as its top-level frames, in groups that halve until Figma accepts them. The pieces are
// put back together as the full REST file JSON `figcraft-cli convert` reads. A page that cannot be
// loaded is reported and left empty; the other pages still open.

type Styles = Record<string, unknown>;

interface NodesEntry {
  document: FigmaRestNode;
  components?: Styles;
  componentSets?: Styles;
  styles?: Styles;
}

interface NodesResponse {
  nodes?: Record<string, NodesEntry | null>;
}

interface HeadFile extends FigmaRestFile {
  schemaVersion?: number;
}

export interface FigmaPageError {
  pageId: string;
  name: string;
  error: string;
  /** The `FigmaError` code (`too_large`, `forbidden`, …) for the app's readable message. */
  errorCode: string | null;
}

export interface LoadedFigmaFile {
  file: FigmaRestFile & {
    schemaVersion?: number;
    components: Styles;
    componentSets: Styles;
    styles: Styles;
  };
  pageErrors: FigmaPageError[];
}

export interface PageProgress {
  /** `loading` (pages from Figma), `converting` (figcraft-cli), `rendering` (preview cache). */
  phase: "loading" | "converting" | "rendering";
  page: string;
  done: number;
  total: number;
}

/** Figma's answer when a response would be too big (HTTP 400, sometimes 413). */
export function isTooLarge(error: unknown): boolean {
  return (
    error instanceof FigmaError &&
    (error.code === "too_large" || /request too large/i.test(error.message))
  );
}

export async function loadFigmaFileByPages(input: {
  rest: FigmaRestClient;
  accountId: string;
  fileKey: string;
  pageIds?: string[];
  onProgress?: (progress: PageProgress) => void;
  signal?: AbortSignal;
}): Promise<LoadedFigmaFile> {
  const { rest, accountId, fileKey, signal } = input;
  const head = await rest.getJson<HeadFile>(
    accountId,
    `/v1/files/${fileKey}`,
    { depth: 1 },
    signal,
  );
  if (!head.document) throw new FigmaError("figma_error", "Figma returned no document.");
  const wanted = input.pageIds?.length ? new Set(input.pageIds) : null;
  const pages = (head.document.children ?? []).filter((page) => !wanted || wanted.has(page.id));
  const merged = { components: {} as Styles, componentSets: {} as Styles, styles: {} as Styles };
  const pageErrors: FigmaPageError[] = [];
  const nodes = async (ids: string[], depth?: number): Promise<NodesEntry[]> => {
    const response = await rest.getJson<NodesResponse>(
      accountId,
      `/v1/files/${fileKey}/nodes`,
      { ids: ids.join(","), depth },
      signal,
    );
    return ids.map((id) => {
      const entry = response.nodes?.[id];
      if (!entry?.document) throw new FigmaError("not_found", `Figma did not return node ${id}.`);
      Object.assign(merged.components, entry.components);
      Object.assign(merged.componentSets, entry.componentSets);
      Object.assign(merged.styles, entry.styles);
      return entry;
    });
  };
  /** Nodes in order, halving the group each time Figma says it is too large. */
  const many = async (ids: string[]): Promise<FigmaRestNode[]> => {
    if (ids.length === 0) return [];
    try {
      return (await nodes(ids)).map((entry) => entry.document);
    } catch (error) {
      if (!isTooLarge(error) || ids.length === 1) throw error;
      const half = Math.ceil(ids.length / 2);
      return [...(await many(ids.slice(0, half))), ...(await many(ids.slice(half)))];
    }
  };
  const loadPage = async (page: FigmaRestNode): Promise<FigmaRestNode> => {
    try {
      return (await nodes([page.id]))[0].document;
    } catch (error) {
      if (!isTooLarge(error)) throw error;
    }
    const [shallow] = await nodes([page.id], 1);
    const children = await many((shallow.document.children ?? []).map((child) => child.id));
    return { ...shallow.document, children };
  };

  const loaded: FigmaRestNode[] = [];
  for (const [index, page] of pages.entries()) {
    if (signal?.aborted) throw cancelledError();
    input.onProgress?.({
      phase: "loading",
      page: page.name ?? page.id,
      done: index,
      total: pages.length,
    });
    try {
      loaded.push(await loadPage(page));
    } catch (error) {
      if (stopsTheOpen(error)) throw error;
      pageErrors.push(pageError(page, error));
      loaded.push({ ...page, children: [] });
    }
  }
  input.onProgress?.({ phase: "loading", page: "", done: pages.length, total: pages.length });
  if (pages.length > 0 && pageErrors.length === pages.length) throw noPageError(pageErrors);
  return {
    file: {
      name: head.name,
      lastModified: head.lastModified,
      version: head.version,
      schemaVersion: head.schemaVersion,
      document: { ...head.document, children: loaded },
      ...merged,
    },
    pageErrors,
  };
}

/** Errors that end the whole open rather than one page: sign-in, rate limit, the user's cancel. */
function stopsTheOpen(error: unknown): boolean {
  return (
    error instanceof FigmaError && ["auth_failed", "rate_limited", "cancelled"].includes(error.code)
  );
}

function pageError(page: FigmaRestNode, error: unknown): FigmaPageError {
  return {
    pageId: page.id,
    name: page.name ?? page.id,
    error: error instanceof Error ? error.message : String(error),
    errorCode: error instanceof FigmaError ? error.code : null,
  };
}

/** Every page failed: the open fails, with the shared code when all pages failed the same way. */
function noPageError(pageErrors: FigmaPageError[]): FigmaError {
  const first = pageErrors[0]?.errorCode ?? null;
  const code =
    pageErrors.every((entry) => entry.errorCode === first) && first ? first : "figma_error";
  return new FigmaError(
    code,
    `Could not load any page: ${pageErrors.map((entry) => `${entry.name}: ${entry.error}`).join("; ")}`,
  );
}
