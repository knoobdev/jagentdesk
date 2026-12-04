import type { FigcraftFigmaNotSaved } from "@jagentdesk/protocol/figcraft/rpc-schemas";
import type { SecretStore } from "../../../../../packages/server/src/server/plugins/builtin/host-api.js";
import type { FigmaAccounts } from "../accounts.js";
import { FigmaError } from "../rest.js";
import type { FigmaRestNode } from "../save-plan.js";
import { encodeMessage, type KiwiValue } from "./kiwi.js";
import { materialize, nodeChangeFields, type LiveOp } from "./plan.js";
import { guidKey, LiveSession, LiveSyncError, type LiveCredentials } from "./session.js";
import { figCanvas } from "./wire.js";

// Live sync like the Figma app (spec 48.2b/48.3b, ADR-0086 §2): unofficial, per Figma account,
// off by default, turned on only with `acceptRisk` (the app's risk dialog). The sign-in comes from
// the desktop "Sign in to Figma" window: the figma.com session cookie and the multiplayer URL the
// page opened. Both go to the built-in secret store (`figcraft/figma/<id>/live`) and never leave
// the daemon: no response, push or log carries them.
//
// Turning the switch on without a stored sign-in gives `not_signed_in`. A failure (protocol
// change, refused connection) parks the account: `sign_in_again` when the server refused the
// cookie, else `unavailable` for RETRY_AFTER_MS, during which every open and
// save takes the official path without trying Live sync again (no retry storm). Turning the
// switch off and on, or a new sign-in, clears the wait.

export const RETRY_AFTER_MS = 10 * 60_000;
const BATCH_SIZE = 50;
/** Tests point the allowed sync origin at a local fake (`ws://127.0.0.1:<port>`); never a proxy. */
export const LIVE_ORIGIN_ENV = "JAGENTDESK_FIGCRAFT_FIGMA_MULTIPLAYER_ORIGIN";
const FIGMA_SYNC_HOSTS = new Set(["www.figma.com", "figma.com"]);

interface StoredLive {
  cookie: string;
  userAgent: string;
  /** The multiplayer URL with the file key as `{fileKey}` and no tracking session id. */
  urlTemplate: string;
}

export interface LiveSignIn {
  /** `name=value` pairs of the figma.com cookies. */
  cookies: { name: string; value: string }[];
  multiplayerUrl: string;
  userAgent: string;
}

const secretKey = (accountId: string) => `figcraft/figma/${accountId}/live`;

/**
 * `wss://www.figma.com/api/multiplayer/<key>?…` → a template for any file. The query string is
 * kept byte for byte (the server rejects a re-serialized one, figma-kiwi-protocol
 * `lat.md/standalone-client.md`); only the file key and `tracking_session_id` are swapped.
 */
export function multiplayerTemplate(
  raw: string,
  allowedOrigin = process.env[LIVE_ORIGIN_ENV],
): string {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new FigmaError("invalid_input", "The sign-in did not capture Figma's sync address.");
  }
  const official = url.protocol === "wss:" && FIGMA_SYNC_HOSTS.has(url.hostname);
  const local = Boolean(allowedOrigin) && `${url.protocol}//${url.host}` === allowedOrigin;
  if (!official && !local)
    throw new FigmaError("invalid_input", "The sync address is not Figma's.");
  const match = /\/api\/multiplayer\/([A-Za-z0-9]+)/.exec(raw);
  if (!match)
    throw new FigmaError("invalid_input", "The sign-in did not capture Figma's sync address.");
  return raw.trim().replace(match[0], "/api/multiplayer/{fileKey}");
}

export function urlForFile(template: string, fileKey: string, tracking: string): string {
  const url = template.replace("{fileKey}", fileKey);
  return /tracking_session_id=[^&]*/.test(url)
    ? url.replace(/tracking_session_id=[^&]*/, `tracking_session_id=${tracking}`)
    : url;
}

function trackingId(): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  let out = "";
  for (let i = 0; i < 16; i++) out += alphabet[Math.floor(Math.random() * alphabet.length)];
  return out;
}

export interface LiveScene {
  /** A `.fig` canvas of the whole file for `figcraft-cli convert`. */
  canvas: Uint8Array;
  /** The node tree in REST shape (ids and names) for the FigCraft → Figma id map. */
  tree: { document: FigmaRestNode };
}

export class LiveSync {
  constructor(
    private readonly accounts: FigmaAccounts,
    private readonly secrets: SecretStore,
    private readonly now: () => number = Date.now,
  ) {}

  /** Turning on needs the risk dialog's answer; turning off forgets the sign-in. */
  async setEnabled(accountId: string, enabled: boolean, acceptRisk: boolean): Promise<void> {
    this.accounts.get(accountId);
    if (!enabled) {
      await this.secrets.delete(secretKey(accountId));
      await this.accounts.setLiveSync(accountId, null);
      return;
    }
    if (!acceptRisk)
      throw new FigmaError("invalid_input", "Live sync needs the risk to be accepted first.");
    const stored = await this.stored(accountId);
    await this.accounts.setLiveSync(accountId, {
      state: stored ? "on" : "not_signed_in",
      error: null,
      acceptedRisk_ms: this.now(),
      retryAfter_ms: null,
    });
  }

  async signIn(accountId: string, input: LiveSignIn): Promise<void> {
    const current = this.accounts.liveSync(accountId);
    if (!current)
      throw new FigmaError("invalid_input", "Turn on Live sync for this account first.");
    const cookie = input.cookies
      .filter((entry) => entry.name && !/[;\r\n]/.test(entry.name + entry.value))
      .map((entry) => `${entry.name}=${entry.value}`)
      .join("; ");
    if (!cookie) throw new FigmaError("invalid_input", "The sign-in returned no Figma session.");
    const stored: StoredLive = {
      cookie,
      userAgent: input.userAgent || "Mozilla/5.0",
      urlTemplate: multiplayerTemplate(input.multiplayerUrl),
    };
    await this.secrets.set(secretKey(accountId), JSON.stringify(stored));
    await this.accounts.setLiveSync(accountId, {
      ...current,
      state: "on",
      error: null,
      retryAfter_ms: null,
    });
  }

  /** On, signed in, and not waiting after a failure. */
  usable(accountId: string): boolean {
    const live = this.accounts.liveSync(accountId);
    if (!live || ["off", "not_signed_in", "sign_in_again"].includes(live.state)) return false;
    if (live.state === "unavailable" && (live.retryAfter_ms ?? 0) > this.now()) return false;
    return true;
  }

  /** Records a failure and returns the notice the app shows; never contains the cookie. */
  async failed(accountId: string, error: unknown): Promise<string> {
    const live = this.accounts.liveSync(accountId);
    const reason = error instanceof Error ? error.message : String(error);
    if (!live) return `Live sync is unavailable: ${reason}`;
    if (error instanceof LiveSyncError && error.kind === "sign_in_again") {
      await this.secrets.delete(secretKey(accountId));
      await this.accounts.setLiveSync(accountId, {
        ...live,
        state: "sign_in_again",
        error: reason,
      });
      return `Live sync is unavailable: ${reason} Sign in to Figma again.`;
    }
    await this.accounts.setLiveSync(accountId, {
      ...live,
      state: "unavailable",
      error: reason,
      retryAfter_ms: this.now() + RETRY_AFTER_MS,
    });
    return `Live sync is unavailable: ${reason}`;
  }

  private async stored(accountId: string): Promise<StoredLive | null> {
    const raw = await this.secrets.get(secretKey(accountId));
    if (!raw) return null;
    try {
      return JSON.parse(raw) as StoredLive;
    } catch {
      return null;
    }
  }

  private async connect(accountId: string, fileKey: string) {
    const stored = await this.stored(accountId);
    if (!stored) throw new LiveSyncError("sign_in_again", "No Figma sign-in for Live sync.");
    const credentials: LiveCredentials = { cookie: stored.cookie, userAgent: stored.userAgent };
    return LiveSession.connect({
      url: urlForFile(stored.urlTemplate, fileKey, trackingId()),
      credentials,
    });
  }

  /** The whole file through the multiplayer scenegraph, as a `.fig` FigCraft imports. */
  async openScene(accountId: string, fileKey: string): Promise<LiveScene> {
    const { session, scene } = await this.connect(accountId, fileKey);
    try {
      const nodes = [...scene.nodes.values()];
      const message = encodeMessage(scene.schema, "Message", {
        type: "NODE_CHANGES",
        nodeChanges: nodes,
      });
      return { canvas: figCanvas(scene.schemaBytes, message), tree: sceneTree(nodes) };
    } finally {
      await session.close();
    }
  }

  /**
   * Sends batches from `start` as NodeChanges on one connection; after each acknowledged batch
   * `onBatch` gets the Figma ids of the layers it made (to persist before the next one).
   */
  async send(input: {
    accountId: string;
    fileKey: string;
    batches: LiveOp[][];
    start: number;
    created: Record<string, string>;
    notSaved: FigcraftFigmaNotSaved[];
    onBatch: (index: number, made: Record<string, string>) => Promise<void>;
  }): Promise<void> {
    const { session, scene } = await this.connect(input.accountId, input.fileKey);
    try {
      const allowed = nodeChangeFields(scene.schema);
      let local = 0;
      for (const node of scene.nodes.values())
        if (node.guid?.sessionID === scene.sessionID)
          local = Math.max(local, node.guid.localID ?? 0);
      const created = { ...input.created };
      for (let index = input.start; index < input.batches.length; index++) {
        const { nodeChanges, made } = materialize({
          ops: input.batches[index],
          sessionID: scene.sessionID,
          nextLocalID: () => ++local,
          created,
          allowed,
          notSaved: input.notSaved,
        });
        await session.mutate(nodeChanges);
        Object.assign(created, made);
        await input.onBatch(index, made);
      }
    } finally {
      await session.close();
    }
  }
}

export function splitLiveBatches(ops: LiveOp[]): LiveOp[][] {
  const batches: LiveOp[][] = [];
  for (let index = 0; index < ops.length; index += BATCH_SIZE)
    batches.push(ops.slice(index, index + BATCH_SIZE));
  return batches;
}

/** Parent/child tree of a scenegraph by `parentIndex` (children in position order). */
export function sceneTree(nodes: KiwiValue[]): { document: FigmaRestNode } {
  const byId = new Map<string, FigmaRestNode>();
  const position = new Map<string, string>();
  for (const node of nodes) {
    const id = guidKey(node.guid);
    byId.set(id, { id, name: node.name ?? "", type: node.type ?? "UNKNOWN", children: [] });
    position.set(id, node.parentIndex?.position ?? "");
  }
  let document: FigmaRestNode | null = null;
  for (const node of nodes) {
    const entry = byId.get(guidKey(node.guid));
    if (!entry) continue;
    if (node.type === "DOCUMENT") document = entry;
    const parent = node.parentIndex?.guid ? byId.get(guidKey(node.parentIndex.guid)) : undefined;
    if (parent && parent !== entry) parent.children?.push(entry);
  }
  const at = (entry: FigmaRestNode) => position.get(entry.id) ?? "";
  for (const entry of byId.values())
    entry.children?.sort((a, b) => {
      if (at(a) === at(b)) return 0;
      return at(a) < at(b) ? -1 : 1;
    });
  if (!document) throw new LiveSyncError("unavailable", "Figma's scenegraph has no document node.");
  return { document };
}
