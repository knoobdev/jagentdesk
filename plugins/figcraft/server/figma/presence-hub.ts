import type { FigcraftFigmaPresence } from "@jagentdesk/protocol/figcraft/rpc-schemas";
import type { FigmaViewer, PresenceState } from "./live/presence.js";
import { PresenceWatch } from "./live/presence.js";
import type { LiveCredentials } from "./live/session.js";
import { NodePaths } from "./node-paths.js";

// Who is viewing an open Figma file (spec 48.2e): one listening sync connection per file while at
// least one editor watches it, shared by every app session watching it. Updates are coalesced to
// at most 20 a second and sent only when something changed (spec 48.2a F4: nothing while idle).
// Each viewer's selection is turned into layer paths of FigCraft's copy of their page
// (node-paths.ts), so the editor outlines the same layers.

/** At most 20 updates a second (spec 48.2e). */
export const PRESENCE_MIN_INTERVAL_MS = 50;

export interface PresenceTarget {
  accountId: string;
  fileKey: string;
  /** Figma pages: id, name and the tree file their layer paths come from. */
  pages: { id: string; name: string; treeFile: string | null }[];
  /** A copy kept whole (from before paging): one tree for every page. */
  wholeTree: string | null;
}

export interface PresenceSource {
  target(file: string): Promise<PresenceTarget>;
  connection(
    accountId: string,
    fileKey: string,
  ): Promise<{ url: string; credentials: LiveCredentials }>;
  refused(accountId: string): Promise<void>;
}

type Listener = (presence: FigcraftFigmaPresence) => void;

interface Entry {
  target: PresenceTarget;
  watch: PresenceWatch | null;
  listeners: Set<Listener>;
  latest: FigcraftFigmaPresence;
  pending: { state: PresenceState; viewers: FigmaViewer[]; reason: string | null } | null;
  timer: NodeJS.Timeout | null;
  lastSent: number;
  lastJson: string;
}

export class FigmaPresenceHub {
  private readonly entries = new Map<string, Entry>();
  private readonly paths = new NodePaths();

  constructor(private readonly source: PresenceSource) {}

  /** Starts (or joins) watching `file`; `listener` gets the current state at once, then changes. */
  async watch(file: string, listener: Listener): Promise<() => void> {
    const target = await this.source.target(file);
    const key = `${target.accountId}/${target.fileKey}`;
    let entry = this.entries.get(key);
    if (!entry) {
      entry = {
        target,
        watch: null,
        listeners: new Set(),
        latest: {
          path: file,
          state: "connecting",
          viewers: [],
          error: null,
          pages: target.pages.map((page) => ({ id: page.id, name: page.name })),
        },
        pending: null,
        timer: null,
        lastSent: 0,
        lastJson: "",
      };
      this.entries.set(key, entry);
      const created = entry;
      const { url, credentials } = await this.source.connection(target.accountId, target.fileKey);
      // Unwatched while connecting.
      if (this.entries.get(key) !== created) return () => undefined;
      created.watch = new PresenceWatch({
        url,
        credentials,
        onChange: (state, viewers, reason) => this.changed(key, created, state, viewers, reason),
      });
      created.watch.onRefused(() => void this.source.refused(target.accountId));
    }
    entry.listeners.add(listener);
    listener({ ...entry.latest, path: file });
    const held = entry;
    return () => {
      held.listeners.delete(listener);
      if (held.listeners.size > 0 || this.entries.get(key) !== held) return;
      this.entries.delete(key);
      held.watch?.stop();
      if (held.timer) clearTimeout(held.timer);
    };
  }

  /** Files watched now (tests and diagnostics). */
  get watching(): number {
    return this.entries.size;
  }

  stopAll(): void {
    for (const entry of this.entries.values()) {
      entry.watch?.stop();
      if (entry.timer) clearTimeout(entry.timer);
    }
    this.entries.clear();
  }

  private changed(
    key: string,
    entry: Entry,
    state: PresenceState,
    viewers: FigmaViewer[],
    reason: string | null,
  ): void {
    entry.pending = { state, viewers, reason };
    if (entry.timer) return;
    const wait = Math.max(0, entry.lastSent + PRESENCE_MIN_INTERVAL_MS - Date.now());
    entry.timer = setTimeout(() => void this.flush(key, entry), wait);
    entry.timer.unref();
  }

  private async flush(key: string, entry: Entry): Promise<void> {
    const pending = entry.pending;
    entry.pending = null;
    if (!pending || this.entries.get(key) !== entry) {
      entry.timer = null;
      return;
    }
    const viewers = await this.describe(entry.target, pending.viewers).catch(() => []);
    const presence: FigcraftFigmaPresence = {
      path: entry.latest.path,
      state: pending.state,
      viewers,
      error: pending.reason,
      pages: entry.latest.pages,
    };
    entry.timer = null;
    entry.lastSent = Date.now();
    const json = JSON.stringify(presence);
    if (json !== entry.lastJson) {
      entry.lastJson = json;
      entry.latest = presence;
      for (const listener of entry.listeners) listener(presence);
    }
    // Changes that came while the paths were looked up (set by `changed` meanwhile).
    const next = entry.pending as Entry["pending"];
    if (next && !entry.timer) {
      entry.pending = null;
      this.changed(key, entry, next.state, next.viewers, next.reason);
    }
  }

  private async describe(target: PresenceTarget, viewers: FigmaViewer[]) {
    const pages = new Map(target.pages.map((page) => [page.id, page]));
    return Promise.all(
      viewers.map(async (viewer) => {
        const page = viewer.pageId ? pages.get(viewer.pageId) : undefined;
        const tree = page?.treeFile ?? target.wholeTree;
        let selectionPaths: [string, number][][] = [];
        if (tree && viewer.selection.length > 0) {
          const located = await this.paths.locate(tree, viewer.selection);
          selectionPaths = viewer.selection.flatMap((id) => {
            const at = located.get(id);
            return at && at.path.length > 0 && (!viewer.pageId || at.pageId === viewer.pageId)
              ? [at.path]
              : [];
          });
        }
        return {
          id: String(viewer.sessionId),
          name: viewer.name || "Figma user",
          initials: initials(viewer.name),
          color: viewer.color,
          pageId: viewer.pageId,
          pageName: page?.name ?? null,
          cursor: viewer.cursor,
          viewport: viewer.viewport,
          selectionPaths,
        };
      }),
    );
  }
}

/** "Ada Lovelace" → "AL", "ada" → "A" (spec 48.2e: initials, never the picture). */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words
    .map((word) => [...word].find((char) => /[\p{L}\p{N}]/u.test(char)) ?? "")
    .filter(Boolean)
    .slice(0, 2)
    .join("");
  return (letters || "?").toUpperCase();
}
