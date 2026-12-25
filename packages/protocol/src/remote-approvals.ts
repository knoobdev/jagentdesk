import { z } from "zod";

/**
 * Standing approvals for tools that act on a remote machine (spec 07.5.12, ADR-0096). Gated on
 * `server_info.features.remoteApprovals`; every RPC needs `daemon.manage`. No RPC creates a rule:
 * only answering a permission card does.
 */

export const RemoteApprovalTargetSchema = z.object({
  /** `device:<device key>` or `ssh:<serverId>`. */
  key: z.string(),
  label: z.string(),
});

export const RemoteApprovalScopeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("host") }),
  z.object({ kind: z.literal("chat"), agentId: z.string(), title: z.string().nullable() }),
]);

export const RemoteApprovalRuleSchema = z.object({
  id: z.string(),
  scope: RemoteApprovalScopeSchema,
  target: RemoteApprovalTargetSchema,
  createdAt_ms: z.number(),
  lastUsedAt_ms: z.number().nullable(),
});

export const RemoteApprovalsStateSchema = z.object({
  bypass: z.boolean(),
  rules: z.array(RemoteApprovalRuleSchema),
});

export type RemoteApprovalTarget = z.infer<typeof RemoteApprovalTargetSchema>;
export type RemoteApprovalRule = z.infer<typeof RemoteApprovalRuleSchema>;
export type RemoteApprovalsState = z.infer<typeof RemoteApprovalsStateSchema>;

export const RemoteApprovalsListRequestSchema = z.object({
  type: z.literal("remote.approvals.list.request"),
  requestId: z.string(),
  observe: z.boolean().optional(),
});
export const RemoteApprovalsListResponseSchema = z.object({
  type: z.literal("remote.approvals.list.response"),
  payload: z.object({
    requestId: z.string(),
    bypass: z.boolean(),
    rules: z.array(RemoteApprovalRuleSchema),
    subscriptionId: z.string().optional(),
  }),
});
/** The whole state, not a delta. */
export const RemoteApprovalsChangedSchema = z.object({
  type: z.literal("remote.approvals.changed"),
  payload: z.object({
    subscriptionId: z.string(),
    bypass: z.boolean(),
    rules: z.array(RemoteApprovalRuleSchema),
  }),
});

export const RemoteApprovalsSetBypassRequestSchema = z.object({
  type: z.literal("remote.approvals.set_bypass.request"),
  requestId: z.string(),
  bypass: z.boolean(),
});
export const RemoteApprovalsSetBypassResponseSchema = z.object({
  type: z.literal("remote.approvals.set_bypass.response"),
  payload: z.object({ requestId: z.string(), bypass: z.boolean() }),
});

export const RemoteApprovalsRemoveRequestSchema = z.object({
  type: z.literal("remote.approvals.remove.request"),
  requestId: z.string(),
  ruleId: z.string(),
});
export const RemoteApprovalsRemoveResponseSchema = z.object({
  type: z.literal("remote.approvals.remove.response"),
  payload: z.object({ requestId: z.string(), ruleId: z.string() }),
});

/** Card metadata key the daemon sets on a remote-machine card (`{ key, label }`). */
export const REMOTE_APPROVAL_METADATA_KEY = "remoteApproval";
/** The card action that changes the host's policy; hidden without `daemon.manage`. */
export const REMOTE_APPROVAL_ALWAYS_ACTION_ID = "allow_always";
