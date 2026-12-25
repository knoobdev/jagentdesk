import type { AgentSnapshotPayload } from "@jagentdesk/protocol/messages";
import type { UserComposerAttachment } from "@/attachments/types";
import type { DraftCreateAttempt } from "@/composer/draft/create-flow";
import { generateDraftId } from "@/stores/draft-keys";

/** What the composer held when the message went out, to put back if the create fails. */
export interface DockChatComposerContent {
  text: string;
  attachments: UserComposerAttachment[];
}

export type DockChatOutcome =
  | { status: "created"; result: AgentSnapshotPayload }
  | { status: "failed"; error: Error };

export interface DockChatRun {
  attempt: DraftCreateAttempt;
  cwd: string;
  composer: DockChatComposerContent;
  promise: Promise<AgentSnapshotPayload>;
  /** Set when the create settles, whether or not a dock is on screen to show it. */
  outcome: DockChatOutcome | null;
}

export interface DockWorkspace {
  workspaceId: string;
  cwd: string;
}

/**
 * One dock chat's create, owned by the dock (server + tab) and not by the mounted component: the
 * user may leave the screen while `agent.create` runs (it can take 30 s) and come back.
 */
export interface DockChatSession {
  readonly key: string;
  /** Stable for the dock until its agent is created, so the draft text survives a remount. */
  readonly draftId: string;
  run: DockChatRun | null;
  /** The workspace a failed attempt made; the next send in the same folder may use it again. */
  workspace: { cwd: string; workspace: DockWorkspace } | null;
}

const sessions = new Map<string, DockChatSession>();

export function getDockChatSession(serverId: string, tabId: string): DockChatSession {
  const key = JSON.stringify([serverId, tabId]);
  let session = sessions.get(key);
  if (!session) {
    session = { key, draftId: generateDraftId(), run: null, workspace: null };
    sessions.set(key, session);
  }
  return session;
}

/** The create still running for this dock, if any. */
export function inFlightDockChatRun(session: DockChatSession): DockChatRun | null {
  return session.run && !session.run.outcome ? session.run : null;
}

/**
 * Starts the dock's create, or returns the one already running for the same message (a remounted
 * dock resuming it), so one send makes one `agent.create`.
 */
export function startDockChatRun(
  session: DockChatSession,
  input: Omit<DockChatRun, "promise" | "outcome"> & {
    create: () => Promise<AgentSnapshotPayload>;
  },
): Promise<AgentSnapshotPayload> {
  const running = inFlightDockChatRun(session);
  if (running && running.attempt.clientMessageId === input.attempt.clientMessageId) {
    return running.promise;
  }
  const promise = input.create();
  const run: DockChatRun = {
    attempt: input.attempt,
    cwd: input.cwd,
    composer: input.composer,
    promise,
    outcome: null,
  };
  session.run = run;
  // Recorded for a dock that comes back later; the mounted dock awaits `promise` itself.
  promise.then(
    (result) => {
      run.outcome = { status: "created", result };
      return undefined;
    },
    (error: unknown) => {
      run.outcome = {
        status: "failed",
        error: error instanceof Error ? error : new Error(String(error)),
      };
    },
  );
  return promise;
}

/**
 * A dock on screen showed the outcome. A created agent ends the dock's draft (the next chat starts
 * fresh); a failure keeps the dock and the workspace it made for the next send.
 */
export function settleDockChatSession(session: DockChatSession, outcome: DockChatOutcome): void {
  if (outcome.status === "created") {
    if (sessions.get(session.key) === session) sessions.delete(session.key);
    return;
  }
  session.run = null;
}

/**
 * The dock's workspace for a send in `cwd`: the one a failed attempt made in the same folder while
 * the host still lists it, else a new one. The user may archive or delete that workspace between
 * sends; reusing it then would fail every retry until a reload.
 */
export async function dockChatWorkspace(
  session: DockChatSession,
  cwd: string,
  create: () => Promise<DockWorkspace>,
  isListed: (workspaceId: string) => boolean,
): Promise<DockWorkspace> {
  const kept = session.workspace;
  if (kept?.cwd === cwd && isListed(kept.workspace.workspaceId)) return kept.workspace;
  const workspace = await create();
  session.workspace = { cwd, workspace };
  return workspace;
}
