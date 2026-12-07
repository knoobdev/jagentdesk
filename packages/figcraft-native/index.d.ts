// Types of @jagentdesk/figcraft-native (src/*.rs). Every heavy call runs on the document's own
// engine thread and returns a promise; the daemon's event loop and libuv's pool never wait on it.

export interface PageInfo {
  index: number;
  /** The page's node id. */
  id: number;
  name: string;
  /** Layers on the page (the page itself not counted). */
  nodes: number;
}

export interface DocInfo {
  name: string;
  nodes: number;
  pages: PageInfo[];
  /** What opening repaired, approximated or left out. */
  notes: string[];
  ms: number;
}

export interface RenderOptions {
  /** Page indexes; every page when absent. */
  pages?: number[];
  scale: number;
  /** Shrink a page so its longer side fits this many pixels. */
  maxSide?: number;
}

export interface PageRender {
  index: number;
  name: string;
  png?: Buffer;
  width: number;
  height: number;
  empty: boolean;
  error?: string;
  ms: number;
}

export interface RenderSummary {
  rendered: number;
  empty: number;
  failed: number;
  /** Every page's result; PNGs only when no `onPage` callback streamed them. */
  pages: PageRender[];
  ms: number;
}

export interface WriteResult {
  bytes: number;
  warnings: string[];
  ms: number;
}

export declare class FigcraftDoc {
  constructor();
  /** `.figcraft`, `.fig` (raised layer budget), REST file JSON, `.svg`, `.penpot`, `.sketch`. */
  openFile(path: string): Promise<DocInfo>;
  /** File bytes held in memory; `name`'s extension gives the format. */
  openBytes(bytes: Buffer, name: string): Promise<DocInfo>;
  createEmpty(name: string): Promise<DocInfo>;
  info(): Promise<DocInfo>;
  renderPages(options: RenderOptions, onPage?: (page: PageRender) => void): Promise<RenderSummary>;
  /** `[{command, params}]` as one undo step, all-or-nothing; resolves with the results JSON. */
  apply(script: string): Promise<string>;
  /** Atomic `.figcraft` write; the encode runs from a snapshot off the document's thread. */
  saveFigcraft(path: string): Promise<WriteResult>;
  /**
   * A `.figcraft` copy with the current page as its opening page, without rendering a thumbnail
   * (`thumbnail`: a PNG stored as given). The document itself stays unsaved.
   */
  writeCopy(path: string, thumbnail?: Buffer | null): Promise<WriteResult>;
  exportFig(path: string): Promise<WriteResult>;
  /** FigCraft JSON streamed to a file. */
  exportJson(path: string): Promise<WriteResult>;
  exportPage(
    format: "png" | "svg" | "pdf",
    path: string,
    page?: string | null,
    scale?: number | null,
  ): Promise<WriteResult>;
  isDirty(): Promise<boolean>;
  /** Queued calls finish, then the document is freed on its thread. */
  close(): void;
  readonly closed: boolean;
}

export declare class McpSession {
  /** FigCraft's MCP server confined to the roots (both required). */
  constructor(readRoots: string[], writeRoots: string[]);
  /** One JSON-RPC line; resolves with the reply line, or null for a notification. */
  handle(line: string): Promise<string | null>;
  close(): void;
  readonly closed: boolean;
}

export interface ConfigureOptions {
  /** A private font-store folder (never the user's FigCraft one). */
  fontStoreDir?: string;
}

/** Only the first call before any document opens counts. */
export declare function configure(options: ConfigureOptions): boolean;
export declare function engineVersion(): string;
/** Always false: this module never downloads fonts. */
export declare function fontDownloadsAllowed(): boolean;
/** `tools/list`'s tools as JSON. */
export declare function mcpToolDefinitions(): string;
export declare function mcpProtocolVersion(): string;
/** Hand memory the engine freed back to the system (a closing document does this itself). */
export declare function releaseMemory(): void;
/** Threads the engine's parallel work uses: half the cores, at least 2 (spec 48 §48.2a). */
export declare function engineThreads(): number;
/** Lower the calling thread's priority as the engine's threads are; for import worker threads, never the main one. */
export declare function lowerThisThread(): void;
