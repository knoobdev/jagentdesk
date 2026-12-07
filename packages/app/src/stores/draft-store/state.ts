import { PluginResourceComposerAttachmentSchema } from "@/plugins/attachments/model";
import {
  NEW_WORKSPACE_PICKER_ATTACHMENT_OWNER,
  type AttachmentMetadata,
  type UserComposerAttachment,
} from "@/attachments/types";
import { isWorkspaceFileComposerAttachment } from "@/attachments/workspace-file";
import {
  ForgeSearchItemSchema,
  GitHubSearchItemSchema,
  UploadedFileAttachmentSchema,
  JiraIssueAttachmentSchema,
  AgentAttachmentSchema,
} from "@jagentdesk/protocol/messages";

export const DRAFT_STORE_VERSION = 5;
export const FINALIZED_DRAFT_TTL_MS = 5 * 60 * 1000;

export interface LegacyDraftImage {
  uri: string;
  mimeType?: string;
}

export type PersistedDraftImage = AttachmentMetadata | LegacyDraftImage;

export interface DraftInput {
  text: string;
  attachments: UserComposerAttachment[];
}

export type DraftLifecycleState = "active" | "abandoned" | "sent";

export type CanonicalDraftInput = DraftInput;

export interface DraftRecord {
  input: CanonicalDraftInput;
  lifecycle: DraftLifecycleState;
  updatedAt: number;
  version: number;
}

export interface DraftStoreState {
  drafts: Record<string, DraftRecord>;
  createModalDraft: DraftRecord | null;
}

export function isAttachmentMetadata(value: unknown): value is AttachmentMetadata {
  if (!value || typeof value !== "object") {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record.id === "string" &&
    typeof record.mimeType === "string" &&
    typeof record.storageType === "string" &&
    typeof record.storageKey === "string" &&
    typeof record.createdAt === "number"
  );
}

export function isLegacyDraftImage(value: unknown): value is LegacyDraftImage {
  if (!value || typeof value !== "object") {
    return false;
  }
  const record = value as Record<string, unknown>;
  return typeof record.uri === "string";
}

export function normalizeAttachmentMetadata(image: AttachmentMetadata): AttachmentMetadata {
  return {
    id: image.id,
    mimeType: image.mimeType,
    storageType: image.storageType,
    storageKey: image.storageKey,
    createdAt: image.createdAt,
    ...(typeof image.fileName === "string" || image.fileName === null
      ? { fileName: image.fileName }
      : {}),
    ...(typeof image.byteSize === "number" || image.byteSize === null
      ? { byteSize: image.byteSize }
      : {}),
  };
}

export function isUserComposerAttachment(value: unknown): value is UserComposerAttachment {
  if (!value || typeof value !== "object") {
    return false;
  }
  const record = value as Record<string, unknown>;
  if (record.kind === "image") {
    const metadata = record.metadata;
    return isAttachmentMetadata(metadata);
  }
  if (record.kind === "workspace_file") {
    return isWorkspaceFileComposerAttachment(value);
  }
  if (record.kind === "file") {
    return UploadedFileAttachmentSchema.safeParse(record.attachment).success;
  }
  if (record.kind === "plugin_resource") {
    return PluginResourceComposerAttachmentSchema.safeParse(value).success;
  }
  if (record.kind === "jira_issue") {
    return JiraIssueAttachmentSchema.safeParse(record.attachment).success;
  }
  // Taken back from a queued message with Edit (Paseo #11424).
  if (record.kind === "agent_attachment") {
    return AgentAttachmentSchema.safeParse(record.attachment).success;
  }
  if (
    record.kind !== "forge_issue" &&
    record.kind !== "forge_change_request" &&
    record.kind !== "github_issue" &&
    record.kind !== "github_pr"
  ) {
    return false;
  }
  if (
    record.kind === "github_pr" &&
    record.owner !== undefined &&
    record.owner !== NEW_WORKSPACE_PICKER_ATTACHMENT_OWNER
  ) {
    return false;
  }
  return (
    ForgeSearchItemSchema.safeParse(record.item).success ||
    GitHubSearchItemSchema.safeParse(record.item).success
  );
}

export function normalizeComposerAttachment(
  attachment: UserComposerAttachment,
): UserComposerAttachment {
  if (attachment.kind === "image") {
    return {
      kind: "image",
      metadata: normalizeAttachmentMetadata(attachment.metadata),
    };
  }
  if (attachment.kind === "workspace_file") {
    return {
      kind: "workspace_file",
      path: attachment.path.trim().replace(/^\.\//, ""),
      selection: attachment.selection,
    };
  }
  if (attachment.kind === "github_pr") {
    const item =
      (attachment.item as { kind: string }).kind === "pr"
        ? { ...attachment.item, kind: "change_request" as const }
        : attachment.item;
    return {
      kind: "github_pr",
      item,
      ...(attachment.owner === NEW_WORKSPACE_PICKER_ATTACHMENT_OWNER
        ? { owner: attachment.owner }
        : {}),
    };
  }
  return attachment;
}

export function isCanonicalDraftInput(value: unknown): value is CanonicalDraftInput {
  if (!value || typeof value !== "object") {
    return false;
  }
  const input = value as Record<string, unknown>;
  // COMPAT(draft-cwd): accept legacy persisted drafts that include cwd. Stop accepting after 2026-11-09.
  return (
    typeof input.text === "string" &&
    Array.isArray(input.attachments) &&
    input.attachments.every(isUserComposerAttachment)
  );
}

export function toDraftInputIfReady(
  record: DraftRecord | null | undefined,
): DraftInput | undefined {
  if (!record) {
    return undefined;
  }
  if (record.lifecycle !== "active") {
    return undefined;
  }
  if (!isCanonicalDraftInput(record.input)) {
    return undefined;
  }
  return {
    text: record.input.text,
    attachments: record.input.attachments.map(normalizeComposerAttachment),
  };
}

export function collectReferencedAttachmentIdsFromState(state: DraftStoreState): Set<string> {
  const referencedIds = new Set<string>();

  for (const draftRecord of Object.values(state.drafts)) {
    if (draftRecord.lifecycle !== "active") {
      continue;
    }
    if (!isCanonicalDraftInput(draftRecord.input)) {
      continue;
    }
    for (const attachment of draftRecord.input.attachments) {
      if (attachment.kind === "image") {
        referencedIds.add(attachment.metadata.id);
      }
    }
  }

  const modalRecord = state.createModalDraft;
  if (modalRecord?.lifecycle === "active" && isCanonicalDraftInput(modalRecord.input)) {
    for (const attachment of modalRecord.input.attachments) {
      if (attachment.kind === "image") {
        referencedIds.add(attachment.metadata.id);
      }
    }
  }

  return referencedIds;
}

export function pruneFinalizedDraftRecords(input: {
  drafts: Record<string, DraftRecord>;
  nowMs: number;
}): Record<string, DraftRecord> {
  let changed = false;
  const next: Record<string, DraftRecord> = {};
  for (const [draftKey, record] of Object.entries(input.drafts)) {
    if (record.lifecycle !== "active" && input.nowMs - record.updatedAt >= FINALIZED_DRAFT_TTL_MS) {
      changed = true;
      continue;
    }
    next[draftKey] = record;
  }
  return changed ? next : input.drafts;
}

export function applyClearDraftRecord(input: {
  record: DraftRecord;
  lifecycle?: Exclude<DraftLifecycleState, "active">;
  nowMs: number;
}): DraftRecord | null {
  if (!input.lifecycle) {
    return null;
  }

  return {
    ...input.record,
    input: { text: "", attachments: [] },
    lifecycle: input.lifecycle,
    updatedAt: input.nowMs,
    version: input.record.version + 1,
  };
}

export function editDraftRecordText(
  record: DraftRecord | undefined,
  text: string,
  now: number,
): DraftRecord {
  if (
    record?.input.text === text &&
    (record.lifecycle === "active" || record.lifecycle === "abandoned")
  )
    return record;
  const attachments = record?.lifecycle === "active" ? record.input.attachments : [];
  return {
    input: { text, attachments },
    lifecycle: text.length > 0 || attachments.length > 0 ? "active" : "abandoned",
    updatedAt: now,
    version: (record?.version ?? 0) + 1,
  };
}

const DRAFT_LIFECYCLES: ReadonlySet<string> = new Set(["active", "abandoned", "sent"]);

function isDraftRecord(value: unknown): value is DraftRecord {
  if (!value || typeof value !== "object") {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    isCanonicalDraftInput(record.input) &&
    typeof record.lifecycle === "string" &&
    DRAFT_LIFECYCLES.has(record.lifecycle) &&
    typeof record.updatedAt === "number" &&
    typeof record.version === "number"
  );
}

/**
 * Reads persisted draft state written by another window. Paseo validates it with a zod schema;
 * JAgentDesk's draft store has none, so this checks the same shape by hand. Null when malformed.
 */
export function parseDraftStoreState(value: unknown): DraftStoreState | null {
  if (!value || typeof value !== "object") {
    return null;
  }
  const state = value as Record<string, unknown>;
  const drafts = state.drafts;
  if (!drafts || typeof drafts !== "object" || Array.isArray(drafts)) {
    return null;
  }
  if (!Object.values(drafts).every(isDraftRecord)) {
    return null;
  }
  const createModalDraft = state.createModalDraft ?? null;
  if (createModalDraft !== null && !isDraftRecord(createModalDraft)) {
    return null;
  }
  return { drafts: drafts as Record<string, DraftRecord>, createModalDraft };
}

function isIncomingDraftRecordNewer(
  local: DraftRecord | null | undefined,
  incoming: DraftRecord,
): boolean {
  if (!local) {
    return true;
  }
  if (incoming.updatedAt !== local.updatedAt) {
    return incoming.updatedAt > local.updatedAt;
  }
  return incoming.version > local.version;
}

/**
 * Joins persisted draft state from another window with local state by taking the
 * newest record per draft key (including `"sent"` / `"abandoned"` tombstones).
 * Preserves local references when nothing newer arrived.
 */
export function mergeDraftStoreStates(
  local: DraftStoreState,
  incoming: DraftStoreState,
): DraftStoreState {
  let nextDrafts = local.drafts;
  let draftsChanged = false;
  for (const [draftKey, incomingRecord] of Object.entries(incoming.drafts)) {
    if (!isIncomingDraftRecordNewer(local.drafts[draftKey], incomingRecord)) {
      continue;
    }
    if (!draftsChanged) {
      nextDrafts = { ...local.drafts };
      draftsChanged = true;
    }
    nextDrafts[draftKey] = incomingRecord;
  }

  let nextCreateModalDraft = local.createModalDraft;
  let createModalChanged = false;
  if (
    incoming.createModalDraft &&
    isIncomingDraftRecordNewer(local.createModalDraft, incoming.createModalDraft)
  ) {
    nextCreateModalDraft = incoming.createModalDraft;
    createModalChanged = true;
  }

  if (!draftsChanged && !createModalChanged) {
    return local;
  }
  return {
    drafts: nextDrafts,
    createModalDraft: nextCreateModalDraft,
  };
}
