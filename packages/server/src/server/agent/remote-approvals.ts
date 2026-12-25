import { randomUUID } from "node:crypto";
import { chmod, open, readFile, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import type { Logger } from "pino";
import { z } from "zod";
import type { AgentPermissionAction } from "./agent-sdk-types.js";

/**
 * Standing approvals for tools that act on one remote machine (ADR-0096, spec 33.7). The rules
 * live in `$JAGENTDESK_HOME/remote-approvals.json` (0600, atomic). They name machines and scopes
 * only: never a command, an output or a secret. A file that cannot be read means "no rules".
 */

export const REMOTE_APPROVALS_FILE = "remote-approvals.json";

/** The machine a tool call acts on. `key` is `device:<device key>` or `ssh:<serverId>`. */
export interface RemoteApprovalTarget {
  key: string;
  label: string;
}

export type RemoteApprovalScope = { kind: "host" } | { kind: "chat"; agentId: string };

export interface RemoteApprovalRule {
  id: string;
  scope: RemoteApprovalScope;
  target: RemoteApprovalTarget;
  createdAt_ms: number;
  lastUsedAt_ms: number | null;
}

export interface RemoteApprovalsState {
  bypass: boolean;
  rules: RemoteApprovalRule[];
}

/** The four card actions of ADR-0096 §2, in order. */
export const REMOTE_APPROVAL_ACTION_IDS = {
  once: "allow_once",
  chat: "allow_chat",
  always: "allow_always",
  deny: "deny",
} as const;

/** Card metadata that marks a remote-machine card, so the app can hide `allow_always`. */
export const REMOTE_APPROVAL_METADATA_KEY = "remoteApproval";

const TARGET_KEY = /^(device|ssh):\S.*$/;

export function isRemoteApprovalTargetKey(key: string): boolean {
  return TARGET_KEY.test(key) && key.length <= 512;
}

/** The SSH machine `serverId` as a target key; device targets already carry `device:`. */
export function remoteTargetKeyForServer(serverId: string): string {
  return serverId.startsWith("device:") ? serverId : `ssh:${serverId}`;
}

export function remoteApprovalActions(targetLabel: string): AgentPermissionAction[] {
  return [
    {
      id: REMOTE_APPROVAL_ACTION_IDS.once,
      label: "Allow once",
      behavior: "allow",
      variant: "primary",
    },
    { id: REMOTE_APPROVAL_ACTION_IDS.chat, label: "Allow in this chat", behavior: "allow" },
    {
      id: REMOTE_APPROVAL_ACTION_IDS.always,
      label: `Always allow on ${targetLabel}`,
      behavior: "allow",
    },
    { id: REMOTE_APPROVAL_ACTION_IDS.deny, label: "Deny", behavior: "deny", variant: "danger" },
  ];
}

/** The scope a selected card action grants, or null for a one-off answer. */
export function standingScopeOf(selectedActionId: string | undefined): "chat" | "host" | null {
  if (selectedActionId === REMOTE_APPROVAL_ACTION_IDS.chat) return "chat";
  if (selectedActionId === REMOTE_APPROVAL_ACTION_IDS.always) return "host";
  return null;
}

/** A standing answer the answering session may not give (ADR-0096 §4). The card stays. */
export class RemoteApprovalAccessDenied extends Error {
  readonly code = "access_denied";
  constructor(message: string) {
    super(message);
    this.name = "RemoteApprovalAccessDenied";
  }
}

const TargetSchema = z.object({
  key: z.string().refine(isRemoteApprovalTargetKey),
  label: z.string().max(512),
});
const RuleSchema = z.object({
  id: z.string().min(1).max(128),
  scope: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("host") }),
    z.object({ kind: z.literal("chat"), agentId: z.string().min(1).max(256) }),
  ]),
  target: TargetSchema,
  createdAt_ms: z.number(),
  lastUsedAt_ms: z.number().nullable(),
});
const FileSchema = z.object({
  bypass: z.boolean(),
  rules: z.array(RuleSchema),
});

export interface RemoteApprovalStoreOptions {
  home: string;
  logger?: Logger;
  now?: () => number;
}

export type RemoteApprovalDecision =
  | { kind: "bypass" }
  | { kind: "rule"; rule: RemoteApprovalRule }
  | null;

export class RemoteApprovalStore {
  private state: RemoteApprovalsState = { bypass: false, rules: [] };
  private readonly listeners = new Set<(state: RemoteApprovalsState) => void>();
  private loading: Promise<void> | null = null;
  private queue: Promise<void> = Promise.resolve();
  private readonly now: () => number;

  constructor(private readonly options: RemoteApprovalStoreOptions) {
    this.now = options.now ?? Date.now;
  }

  get path(): string {
    return join(this.options.home, REMOTE_APPROVALS_FILE);
  }

  /** Reads the file once; later calls share the first read. */
  load(): Promise<void> {
    this.loading ??= this.read();
    return this.loading;
  }

  private async read(): Promise<void> {
    let raw: string;
    try {
      const info = await stat(this.path);
      if (process.platform !== "win32" && (info.mode & 0o777) !== 0o600)
        await chmod(this.path, 0o600);
      raw = await readFile(this.path, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT")
        this.options.logger?.warn(
          { file: REMOTE_APPROVALS_FILE, code: (error as NodeJS.ErrnoException).code },
          "Remote approvals unreadable; every remote tool asks",
        );
      return;
    }
    try {
      this.state = FileSchema.parse(JSON.parse(raw));
    } catch {
      // ADR-0096 §6: a corrupt file is "no rules", never "allow everything".
      this.state = { bypass: false, rules: [] };
      this.options.logger?.warn(
        { file: REMOTE_APPROVALS_FILE },
        "Remote approvals file is corrupt; every remote tool asks",
      );
    }
  }

  async snapshot(): Promise<RemoteApprovalsState> {
    await this.load();
    return cloneState(this.state);
  }

  observe(listener: (state: RemoteApprovalsState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * The standing approval for a call to `targetKey` by the agent whose chat lineage (itself, its
   * parent, … on this host) is `lineage`, or null when the card must show.
   */
  async decide(targetKey: string, lineage: readonly string[]): Promise<RemoteApprovalDecision> {
    await this.load();
    if (this.state.bypass) return { kind: "bypass" };
    if (!isRemoteApprovalTargetKey(targetKey)) return null;
    const rule = this.state.rules.find(
      (candidate) =>
        candidate.target.key === targetKey &&
        (candidate.scope.kind === "host" || lineage.includes(candidate.scope.agentId)),
    );
    return rule ? { kind: "rule", rule: { ...rule } } : null;
  }

  /** Whether a rule `rule` covers a call by an agent with this lineage (for waiting cards). */
  static covers(
    rule: Pick<RemoteApprovalRule, "scope" | "target">,
    targetKey: string,
    lineage: readonly string[],
  ): boolean {
    if (rule.target.key !== targetKey) return false;
    return rule.scope.kind === "host" || lineage.includes(rule.scope.agentId);
  }

  /** Records a rule. The same scope and machine keep one rule; its label is refreshed. */
  grant(scope: RemoteApprovalScope, target: RemoteApprovalTarget): Promise<RemoteApprovalRule> {
    if (!isRemoteApprovalTargetKey(target.key))
      return Promise.reject(new Error("Invalid remote approval target"));
    return this.mutate((draft) => {
      const existing = draft.rules.find(
        (rule) => rule.target.key === target.key && sameScope(rule.scope, scope),
      );
      if (existing) {
        existing.target = { key: target.key, label: target.label };
        return { ...existing };
      }
      const rule: RemoteApprovalRule = {
        id: `rap_${randomUUID()}`,
        scope: scope.kind === "host" ? { kind: "host" } : { kind: "chat", agentId: scope.agentId },
        target: { key: target.key, label: target.label },
        createdAt_ms: this.now(),
        lastUsedAt_ms: null,
      };
      draft.rules.push(rule);
      return { ...rule };
    });
  }

  /** Removing a rule that no longer exists succeeds (spec 07.5.12). */
  remove(ruleId: string): Promise<void> {
    return this.mutate((draft) => {
      draft.rules = draft.rules.filter((rule) => rule.id !== ruleId);
    });
  }

  /** Archiving or deleting a chat ends its "in this chat" rules (ADR-0096 §2). */
  async removeChat(agentId: string): Promise<void> {
    await this.load();
    if (
      !this.state.rules.some((rule) => rule.scope.kind === "chat" && rule.scope.agentId === agentId)
    )
      return;
    await this.mutate((draft) => {
      draft.rules = draft.rules.filter(
        (rule) => !(rule.scope.kind === "chat" && rule.scope.agentId === agentId),
      );
    });
  }

  setBypass(bypass: boolean): Promise<void> {
    return this.mutate((draft) => {
      draft.bypass = bypass;
    });
  }

  markUsed(ruleId: string): Promise<void> {
    return this.mutate((draft) => {
      const rule = draft.rules.find((candidate) => candidate.id === ruleId);
      if (rule) rule.lastUsedAt_ms = this.now();
    });
  }

  /**
   * Applies `change` to a copy, saves the copy, and only then makes it the state: a change whose
   * write failed never takes effect (a rule or bypass not on, a removed rule still listed).
   */
  private mutate<T>(change: (draft: RemoteApprovalsState) => T): Promise<T> {
    const result = this.queue.then(async () => {
      await this.load();
      const draft = cloneState(this.state);
      const value = change(draft);
      if (JSON.stringify(draft) !== JSON.stringify(this.state)) {
        await this.persist(draft);
        this.state = draft;
        const snapshot = cloneState(draft);
        for (const listener of this.listeners) listener(snapshot);
      }
      return value;
    });
    this.queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  private async persist(state: RemoteApprovalsState): Promise<void> {
    const temp = join(this.options.home, `.${REMOTE_APPROVALS_FILE}.${randomUUID()}.tmp`);
    try {
      const handle = await open(temp, "wx", 0o600);
      try {
        await handle.writeFile(JSON.stringify(state, null, 2));
        await handle.sync();
      } finally {
        await handle.close();
      }
      await rename(temp, this.path);
      if (process.platform !== "win32") await chmod(this.path, 0o600);
    } finally {
      await rm(temp, { force: true });
    }
  }
}

function sameScope(a: RemoteApprovalScope, b: RemoteApprovalScope): boolean {
  if (a.kind === "host" || b.kind === "host") return a.kind === b.kind;
  return a.agentId === b.agentId;
}

function cloneState(state: RemoteApprovalsState): RemoteApprovalsState {
  return {
    bypass: state.bypass,
    rules: state.rules.map((rule) => ({
      ...rule,
      scope: rule.scope.kind === "host" ? { kind: "host" } : { ...rule.scope },
      target: { ...rule.target },
    })),
  };
}
