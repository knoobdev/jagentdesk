import type {
  FigcraftFigmaComment,
  FigcraftFigmaViewer,
} from "@jagentdesk/protocol/figcraft/rpc-schemas";

// Who is viewing a Figma file and its comment threads, turned into what the editor shows (spec
// 48.2e): the avatar row (at most 4, then "+N"), the people FigCraft draws on the open page (its
// `collab.bridge` command, a JAgentDesk vendor patch: cursors, selection outlines, follow) and the
// comment pins. No React here, so it is tested on its own.

export const MAX_AVATARS = 4;

export interface AvatarRow {
  shown: FigcraftFigmaViewer[];
  /** How many more than the shown ones ("+N"); 0 for none. */
  more: number;
}

/** The avatar row: everyone, by name, at most `max` circles (the last becomes "+N"). */
export function avatarRow(viewers: FigcraftFigmaViewer[], max = MAX_AVATARS): AvatarRow {
  const sorted = [...viewers].sort(
    (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
  );
  if (sorted.length <= max) return { shown: sorted, more: 0 };
  return { shown: sorted.slice(0, max), more: sorted.length - max };
}

/** Whether `viewer` looks at the page open in the editor (a copy without pages: always). */
export function onOpenPage(viewer: FigcraftFigmaViewer, openPage: string | null): boolean {
  if (!openPage || !viewer.pageName) return true;
  return viewer.pageName === openPage;
}

export interface BridgePin {
  id: string;
  label: string;
  color: string;
  resolved: boolean;
  active: boolean;
  at?: [number, number];
  path?: [string, number][];
  offset?: [number, number];
}

export interface BridgeParams {
  peers: {
    client: number;
    name: string;
    color: string;
    cursor?: [number, number];
    viewport?: [number, number, number, number];
    selection?: [string, number][][];
  }[];
  pins: BridgePin[];
}

/** FigCraft's client id for a viewer (Figma's sync session number). */
export function clientId(viewer: FigcraftFigmaViewer): number | null {
  const n = Number(viewer.id);
  return Number.isInteger(n) && n >= 0 && n <= 0xffffffff ? n : null;
}

/** The people on the open page and the pins of its threads, as `collab.bridge` takes them. */
export function bridgeParams(input: {
  viewers: FigcraftFigmaViewer[];
  openPage: string | null;
  threads: CommentThread[];
  showResolved: boolean;
  activeThread: string | null;
  pinColor: string;
}): BridgeParams {
  const peers: BridgeParams["peers"] = [];
  for (const viewer of input.viewers) {
    const client = clientId(viewer);
    if (client === null || !onOpenPage(viewer, input.openPage)) continue;
    peers.push({
      client,
      name: viewer.name,
      color: viewer.color,
      ...(viewer.cursor ? { cursor: [viewer.cursor.x, viewer.cursor.y] as [number, number] } : {}),
      ...(viewer.viewport
        ? {
            viewport: [
              viewer.viewport.x,
              viewer.viewport.y,
              viewer.viewport.width,
              viewer.viewport.height,
            ] as [number, number, number, number],
          }
        : {}),
      ...(viewer.selectionPaths.length > 0 ? { selection: viewer.selectionPaths } : {}),
    });
  }
  const pins: BridgePin[] = [];
  for (const thread of input.threads) {
    const root = thread.root;
    if (root.resolved && !input.showResolved) continue;
    if (input.openPage && root.pageName && root.pageName !== input.openPage) continue;
    const pin: BridgePin = {
      id: root.id,
      label: root.orderId ?? initialsOf(root.author),
      color: input.pinColor,
      resolved: root.resolved,
      active: root.id === input.activeThread,
    };
    if (root.nodePath && root.nodePath.length > 0) {
      pin.path = root.nodePath;
      pin.offset = [root.offsetX ?? 0, root.offsetY ?? 0];
    } else if (typeof root.x === "number" && typeof root.y === "number") pin.at = [root.x, root.y];
    else continue;
    pins.push(pin);
  }
  return { peers, pins };
}

export interface CommentThread {
  root: FigcraftFigmaComment;
  replies: FigcraftFigmaComment[];
  /** Latest activity in the thread (newest first in the list). */
  latest_ms: number;
}

/** Threads: a root (no parent, or a parent that's gone) with its replies, oldest first. */
export function commentThreads(comments: FigcraftFigmaComment[]): CommentThread[] {
  const byId = new Map(comments.map((comment) => [comment.id, comment]));
  const threads = new Map<string, CommentThread>();
  const replies: FigcraftFigmaComment[] = [];
  for (const comment of comments) {
    if (comment.parentId && byId.has(comment.parentId)) replies.push(comment);
    else threads.set(comment.id, { root: comment, replies: [], latest_ms: comment.createdAt_ms });
  }
  for (const reply of replies) {
    const thread = threads.get(reply.parentId ?? "");
    if (!thread) continue;
    thread.replies.push(reply);
    thread.latest_ms = Math.max(thread.latest_ms, reply.createdAt_ms);
  }
  for (const thread of threads.values())
    thread.replies.sort((a, b) => a.createdAt_ms - b.createdAt_ms);
  return [...threads.values()].sort((a, b) => b.latest_ms - a.latest_ms);
}

/** Comments made after `seen_ms` (the badge: new since the Comments tab was last open). */
export function unreadCount(comments: FigcraftFigmaComment[], seen_ms: number): number {
  return comments.filter((comment) => comment.createdAt_ms > seen_ms).length;
}

export function initialsOf(name: string): string {
  const letters = name
    .trim()
    .split(/\s+/)
    .map((word) => [...word].find((char) => /[\p{L}\p{N}]/u.test(char)) ?? "")
    .filter(Boolean)
    .slice(0, 2)
    .join("");
  return (letters || "?").toUpperCase();
}

/** What the bridge answers (see the vendor command's help). */
export interface BridgeAnswer {
  follow: number | null;
  clicked: string | null;
  view?: { center: [number, number]; zoom: number };
  selection?: { path: [string, number][]; origin: [number, number] } | null;
}

export function readBridgeAnswer(value: unknown): BridgeAnswer | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  const follow = typeof v.follow === "number" ? v.follow : null;
  const clicked = typeof v.clicked === "string" ? v.clicked : null;
  const view = v.view as BridgeAnswer["view"] | undefined;
  const selection = (v.selection ?? null) as BridgeAnswer["selection"];
  return { follow, clicked, view, selection };
}
