import { type SettingsDefinition } from "../settings.js";
import { type SettingsState } from "./contracts.js";
import { type ZodType } from "zod";

export type {
  PluginHostProps,
  PluginHostNavigationActions,
  PluginWorkspaceRowBadgeItemProps,
  PluginWorkspaceRowBadgeItemContribution,
  PluginAgentPanelContribution,
  PluginTab,
  PluginPanelProps,
  PluginWorkspacePanelParams,
  PluginAgentPanelParams,
  PluginFilePanelParams,
  PluginFilePanelProps,
  PluginFilePanelContribution,
  PluginScreenProps,
  PluginScreenParams,
  PluginScreenLocation,
  PluginScreenTitle,
  PluginOpenScreenInput,
  PluginScreenContribution,
  PluginSidebarItemProps,
  PluginSidebarViewProps,
  PluginSidebarViewContribution,
  PluginSidebarItemContribution,
  PluginPopoverProps,
  PluginSurfaceProps,
  PluginIconProps,
  PluginIcon,
  PluginProviderIconProps,
  PluginPanelLocation,
  PluginOpenPanelOptions,
  PluginWorkspacePanelProps,
  PluginAgentPanelProps,
  PluginClientOpenPanelOptions,
  PluginClientContext,
  PluginClientContribution,
  PluginWorkspacePanelContribution,
  PluginSettingsScreenContribution,
  PluginSurfaceContribution,
  PluginSidebarContribution,
  PluginTimelineTransformerContribution,
  PluginTimelineItemProps,
  PluginTimelineRendererContribution,
  PluginCommandCapabilities,
  PluginGlobalCommandContext,
  PluginWorkspaceCommandContext,
  PluginAgentCommandContext,
  PluginCommandCenterActionItem,
  PluginCommandCenterItemContribution,
  PluginClientSlashCommandContribution,
  SettingsState,
} from "./contracts.js";
export type {
  PluginNotificationOpenEvent,
  PluginNotificationOpenContext,
  PluginNotificationOpenHandler,
} from "./notifications.js";

export type {
  PluginButton,
  PluginButtonBehavior,
  PluginButtonContentProps,
  PluginButtonContext,
  PluginButtonIcon,
  PluginButtonIconProps,
  PluginButtonMenuEntry,
  PluginButtonRegistration,
  PluginComposerPillContribution,
  PluginHeaderButtonContribution,
} from "./buttons.js";

export { useJAgentDesk } from "./jagentdesk-context.js";

export { useAgent, useWorkspace } from "./client-state.js";

export type {
  PluginComposer,
  PluginComposerAttachment,
  PluginComposerFocusOptions,
  PluginComposerItemContribution,
  PluginComposerItemProps,
  PluginComposerSelector,
} from "./composer.js";
export type {
  PluginActionContribution,
  PluginActionDeclined,
  PluginActionEvent,
  PluginActionHandler,
  PluginActionHandlerOptions,
  PluginActionScope,
  PluginActionScopeOptions,
  PluginKeybindingContribution,
  PluginKeybindingWhen,
} from "./actions.js";
export type {
  PluginNewWorkspace,
  PluginNewWorkspaceItemContribution,
  PluginNewWorkspaceItemProps,
} from "./new-workspace.js";

export { useRpc, useSubscription, type PluginSubscriptionState } from "./rpc-context.js";

export type {
  PluginSubscribeOptions,
  PluginSubscriptionClosed,
  PluginSubscriptionHandle,
} from "../rpc.js";

export declare function useSettings<Schema extends ZodType>(
  definition: SettingsDefinition<Schema>,
): SettingsState<Schema>;

import type {
  PluginActionHandler,
  PluginActionHandlerOptions,
  PluginActionScope,
  PluginActionScopeOptions,
} from "./actions.js";
/**
 * Activates `name` while the component is mounted and `active` holds, inside the surface it is
 * mounted in. A keybinding with `when: { scope: name }` applies only while a scope of that name is
 * active, and the latest active scope wins. A scope inside an unfocused panel or under an open
 * dialog stays inactive. Returns `null` while inactive.
 */
export declare function useActionScope(
  name: string,
  options?: PluginActionScopeOptions,
): PluginActionScope | null;

/**
 * Takes `action` while the component is mounted and its scope is active. The handler in the latest
 * active scope runs first; when it declines, the next one does, then the action's `run`.
 */
export declare function useActionHandler(
  action: string,
  handler: PluginActionHandler,
  options?: PluginActionHandlerOptions,
): void;

/** Configured app host, including hosts that are currently disconnected. */
export interface PluginHostSummary {
  readonly serverId: string;
  readonly label: string;
  readonly status: "idle" | "connecting" | "online" | "offline" | "error";
}

/** Live configured hosts. Supplied by the app's client bundle loader. */
export declare function useHosts(): readonly PluginHostSummary[];

/** Borrow an online host's API under this installation's lifetime. */
export declare function getJAgentDeskClient(
  serverId: string,
): import("@jagentdesk/client").JAgentDeskApi;

/**
 * Open a URL using JAgentDesk's unified link policy:
 * - HTTP(S) URLs open in the system browser
 * - custom app schemes (such as `vscode://` or `mailto:`) go through platform consent
 * - navigable `jagentdesk://` links route inside JAgentDesk
 * - blocked or malformed URLs are ignored
 */
export declare function openExternalUrl(url: string): Promise<void>;

export * from "./file.js";

export { useTabState } from "./tab.js";

export type { PluginI18n } from "./translations.js";

export type { PluginText, PluginMessage, PluginTranslations } from "../text.js";

export { PluginWorkspaceUnavailableError, useWorkspaceLayout } from "./workspace-layout.js";
export type {
  PluginWorkspaceLayout,
  PluginWorkspaceLayoutEvent,
  PluginWorkspaceLayoutState,
  PluginPane,
  PluginLayoutTab,
  PluginTabLocation,
  PluginPanelTarget,
  PluginPanelTargetParams,
  PluginTabPlacement,
  PluginOpenTabOptions,
} from "./workspace-layout.js";

export type { WorkspaceRef, AgentRef, ProjectRef, TerminalRef } from "../refs.js";
export { defineTranslations, useTranslation } from "./translations.js";

export { useComposer, useComposers } from "./composer.js";
export { useNewWorkspace } from "./new-workspace.js";
