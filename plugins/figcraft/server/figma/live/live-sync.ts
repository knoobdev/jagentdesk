import type { FigcraftFigmaNotSaved } from "@jagentdesk/protocol/figcraft/rpc-schemas";
import type { FigmaAccounts } from "../accounts.js";
import { FigmaError } from "../errors.js";
import type { FigmaRestNode } from "../save-plan.js";
import type { KiwiValue } from "./kiwi.js";
import { materialize, nodeChangeFields, type LiveOp } from "./plan.js";
import {
  downloadPages,
  type DownloadedPages,
  type SceneDownloadProgress,
} from "./scene-download.js";
import { guidKey, LiveSession, LiveSyncError, type LiveCredentials } from "./session.js";
import { urlForFile, withInitialNode, withoutInitialNode } from "./sync-url.js";

// Figma over its sync channel, the way the Figma app talks to it (spec 48.2b/48.3b, ADR-0089):
// the only way JAgentDesk opens and saves Figma files. The sign-in (cookies + sync address) comes
// from the account store; Figma refusing it marks the account `sign_in_again` and forgets it.
// Opening streams every page to its own file (`scene-download.ts`); saving sends NodeChanges batches on
// one connection, each confirmed by its `ackID`.

const BATCH_SIZE = 50;

export class FigmaSync {
  constructor(private readonly accounts: FigmaAccounts) {}

  private async credentials(accountId: string) {
    const secret = await this.accounts.credentials(accountId);
    const credentials: LiveCredentials = { cookie: secret.cookie, userAgent: secret.userAgent };
    return { secret, credentials };
  }

  /** Turns a sync failure into the error the app shows; a refused sign-in is forgotten. */
  async failure(accountId: string, error: unknown): Promise<FigmaError> {
    if (error instanceof FigmaError) {
      if (error.code === "sign_in_again") await this.accounts.refused(accountId, error.message);
      return error;
    }
    const reason = error instanceof Error ? error.message : String(error);
    if (error instanceof LiveSyncError && error.kind === "sign_in_again") {
      await this.accounts.refused(accountId, reason);
      return new FigmaError("sign_in_again", `${reason} Sign in to Figma again.`);
    }
    return new FigmaError("unavailable", reason);
  }

  /** Every page of the file, streamed into one frames file per page in `dir` (spec 48.2c). */
  async download(input: {
    accountId: string;
    fileKey: string;
    dir: string;
    onProgress?: (progress: SceneDownloadProgress) => void;
    signal?: AbortSignal;
  }): Promise<DownloadedPages> {
    const { secret, credentials } = await this.credentials(input.accountId);
    try {
      return await downloadPages({
        urlFor: (node) => {
          const url = urlForFile(secret.urlTemplate, input.fileKey);
          return node ? withInitialNode(url, node) : withoutInitialNode(url);
        },
        credentials,
        dir: input.dir,
        onProgress: input.onProgress,
        signal: input.signal,
      });
    } catch (error) {
      if (error instanceof FigmaError && error.code === "cancelled") throw error;
      throw await this.failure(input.accountId, error);
    }
  }

  /**
   * The address and sign-in of a listening connection to `fileKey` (spec 48.2e presence): the
   * first page's address, as the page listing asks it (DOCUMENT and pages).
   */
  async listenConnection(accountId: string, fileKey: string) {
    const { secret, credentials } = await this.credentials(accountId);
    return {
      url: withInitialNode(urlForFile(secret.urlTemplate, fileKey), "0:1"),
      credentials,
    };
  }

  private async connect(accountId: string, fileKey: string) {
    const { secret, credentials } = await this.credentials(accountId);
    return LiveSession.connect({ url: urlForFile(secret.urlTemplate, fileKey), credentials });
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
