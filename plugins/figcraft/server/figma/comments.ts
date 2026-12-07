import { FigmaError } from "./errors.js";
import { FIGMA_WEB_URL, FIGMA_WEB_URL_ENV, type FigmaWebCredentials } from "./web-api.js";

// Writing Figma comments with the web sign-in (spec 48.2e): a reply, a new thread pinned to a
// point or a layer, resolve and reopen. Listing stays in web-api.ts (`/api/file/<key>/comments`,
// documented in allan-simon/figma-kiwi-protocol). The write calls are not in that reference and
// could not be observed on figma.com without writing to a real account, so they follow the
// listing's shape: POST to the same collection, PUT to a comment under it, with the fields Figma's
// REST comments use (`message`, `client_meta`, `comment_id` for a reply) and the web app's
// (`message_meta`, `parent_id`). Any answer that is not a comment is a readable error; nothing is
// retried, so a refused write never doubles.

const REQUEST_TIMEOUT_MS = 30_000;

/** A comment as Figma's comments endpoints return it (the fields this module reads). */
export interface FigmaWebThreadComment {
  id: string;
  message?: string;
  user?: { handle?: string };
  client_meta?: {
    node_id?: string;
    node_offset?: { x?: number; y?: number };
    x?: number;
    y?: number;
    page_id?: string;
  } | null;
  created_at?: string;
  resolved_at?: string | null;
  parent_id?: string | null;
  order_id?: string | number | null;
}

export type CommentPin =
  | { kind: "point"; pageId: string | null; x: number; y: number }
  | { kind: "node"; pageId: string | null; nodeId: string; offsetX: number; offsetY: number };

type Json = Record<string, unknown>;

function record(value: unknown): Json | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : null;
}

/** The comment in an answer: the body, `meta`, `meta.comment` or `comment`. */
function commentIn(body: unknown): FigmaWebThreadComment | null {
  const candidates = [
    record(record(body)?.meta)?.comment,
    record(body)?.meta,
    record(body)?.comment,
    body,
  ];
  for (const candidate of candidates) {
    const c = record(candidate);
    if (c && (typeof c.id === "string" || typeof c.id === "number"))
      return { ...(c as unknown as FigmaWebThreadComment), id: String(c.id) };
  }
  return null;
}

export class FigmaCommentsWriter {
  readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: { baseUrl?: string; fetchImpl?: typeof fetch } = {}) {
    this.baseUrl = (options.baseUrl ?? process.env[FIGMA_WEB_URL_ENV] ?? FIGMA_WEB_URL).replace(
      /\/+$/,
      "",
    );
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  private async send(input: {
    credentials: FigmaWebCredentials;
    method: "POST" | "PUT";
    path: string;
    body: Json;
  }): Promise<unknown> {
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}${input.path}`, {
        method: input.method,
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          Cookie: input.credentials.cookie,
          "User-Agent": input.credentials.userAgent || "Mozilla/5.0",
          Origin: FIGMA_WEB_URL,
          Referer: `${FIGMA_WEB_URL}/`,
          "X-Csrf-Bypass": "yes",
        },
        body: JSON.stringify(input.body),
        redirect: "manual",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      throw new FigmaError(
        "network",
        `Could not reach figma.com: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    if (response.status === 401 || (response.status >= 300 && response.status < 400)) {
      await response.body?.cancel();
      throw new FigmaError("sign_in_again", "Figma refused the saved sign-in.");
    }
    if (response.status === 403) {
      await response.body?.cancel();
      throw new FigmaError("forbidden", "This Figma account can't comment on this file.");
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new FigmaError(
        "figma_error",
        `Figma did not take the comment (HTTP ${response.status}).`,
      );
    }
    try {
      return await response.json();
    } catch {
      throw new FigmaError("figma_error", "figma.com answered in an unexpected format.");
    }
  }

  /** A new thread at `pin`, or a reply to `parentId`. */
  async add(input: {
    credentials: FigmaWebCredentials;
    fileKey: string;
    message: string;
    parentId: string | null;
    pin: CommentPin | null;
  }): Promise<FigmaWebThreadComment> {
    const message = input.message.trim();
    if (!message) throw new FigmaError("invalid_input", "Write a comment first.");
    if (message.length > 10_000) throw new FigmaError("invalid_input", "This comment is too long.");
    if (!input.parentId && !input.pin)
      throw new FigmaError("invalid_input", "A new comment needs a place on the page.");
    const body: Json = { message, message_meta: [{ t: message }] };
    if (input.parentId) {
      body.parent_id = input.parentId;
      body.comment_id = input.parentId;
    } else if (input.pin) {
      const pin = input.pin;
      const clientMeta: Json =
        pin.kind === "node"
          ? { node_id: pin.nodeId, node_offset: { x: pin.offsetX, y: pin.offsetY } }
          : { x: pin.x, y: pin.y };
      if (pin.pageId) clientMeta.page_id = pin.pageId;
      body.client_meta = clientMeta;
    }
    const key = encodeURIComponent(input.fileKey);
    const answer = await this.send({
      credentials: input.credentials,
      method: "POST",
      path: `/api/file/${key}/comments`,
      body,
    });
    const comment = commentIn(answer);
    if (!comment) throw new FigmaError("figma_error", "Figma did not confirm the comment.");
    return comment;
  }

  /** Resolves a thread (or opens it again). */
  async resolve(input: {
    credentials: FigmaWebCredentials;
    fileKey: string;
    commentId: string;
    resolved: boolean;
  }): Promise<FigmaWebThreadComment | null> {
    const key = encodeURIComponent(input.fileKey);
    const answer = await this.send({
      credentials: input.credentials,
      method: "PUT",
      path: `/api/file/${key}/comments/${encodeURIComponent(input.commentId)}`,
      body: { resolved_at: input.resolved ? new Date().toISOString() : null },
    });
    return commentIn(answer);
  }
}
