import { type PluginText } from "./text.js";
import { type PluginSerializableIcon } from "./icons.js";
import { type JsonValue } from "@jagentdesk/protocol/agent-types";
import { type PluginRpcContract } from "./rpc.js";

export interface PluginTheme {
  readonly colors: {
    readonly surface0: string;
    readonly surface1: string;
    readonly surface2: string;
    readonly border: string;
    readonly foreground: string;
    readonly foregroundMuted: string;
    readonly accent: string;
    readonly accentForeground: string;
    readonly statusSuccess: string;
    readonly statusWarning: string;
    readonly statusDanger: string;
  };
}

export interface PluginWorkspaceSnapshot {
  readonly id: string;
  readonly projectId: string;
  readonly projectDisplayName: string;
  readonly projectRootPath: string;
  readonly directory: string;
  readonly projectKind: "git" | "non_git" | "directory";
  readonly kind: "directory" | "local_checkout" | "checkout" | "worktree";
  readonly name: string;
  readonly title: string | null;
  readonly status: "needs_input" | "failed" | "running" | "attention" | "done";
  readonly statusEnteredAt: string | null;
  readonly archivingAt: string | null;
  readonly diffStat: { readonly additions: number; readonly deletions: number } | null;
  /** Structured data stored on the workspace. */
  readonly metadata: Readonly<Record<string, JsonValue>>;
  /**
   * The workspace whose agent created this one, on the same host. Null when the host records no
   * parent, as for root workspaces. The parent may be archived, so `getWorkspace` can return null.
   */
  readonly parentWorkspaceId: string | null;
}

export interface PluginAgentSnapshot {
  readonly id: string;

  readonly workspaceId: string;

  readonly provider: string;

  readonly status: "initializing" | "idle" | "running" | "error" | "closed";

  /** Shells and monitors the agent left running after its turn. 0 when none are live. */
  readonly backgroundWork: { readonly count: number };

  /** A helper hidden from tabs, lists and attention. Fixed at creation. */
  readonly background: boolean;

  readonly createdAt: string;

  readonly updatedAt: string;

  readonly lastActivityAt: string;

  readonly title: string | null;

  readonly cwd: string;

  readonly model: string | null;

  readonly currentModeId: string | null;

  readonly thinkingOptionId: string | null;

  readonly requiresAttention: boolean;

  readonly attentionReason: "finished" | "error" | "permission" | null;

  readonly parentAgentId: string | null;

  readonly labels: Readonly<Record<string, string>>;

  /** Structured data plugins store on the agent. */
  readonly metadata: Readonly<Record<string, JsonValue>>;
}

export interface PluginThemeColors {
  sidebar?: string;
  surface3?: string;
  surface4?: string;
  foregroundExtraMuted?: string;
  surfaceSidebarHover?: string;
  surfaceSidebarSelected?: string;
  background: string;
  foreground: string;
  raised: string;
  control: string;
  border: string;
  accent?: string;
  mutedForeground: string;
  ring: string;
}

export interface PluginThemeContribution<Text extends PluginText = string> {
  id: string;
  name: Text;
  appearance: "light" | "dark";
  colors: PluginThemeColors;
}

export interface PluginAttachmentSourceContribution<Text extends PluginText = string> {
  id: string;
  title: Text;
  icon: PluginSerializableIcon;
  pickerTitle: Text;
  searchPlaceholder: Text;
  search: PluginRpcContract;
}

export type PluginTimelineData = JsonValue;

export interface PluginTimelineItem {
  type: "plugin";
  id?: string;
  kind: string;
  version: number;
  data: PluginTimelineData;
}

export interface PluginTimelineTransformResult {
  items: PluginTimelineItem[];
}

export type PluginCleanup = () => void | Promise<void>;
