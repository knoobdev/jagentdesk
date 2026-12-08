import { createContext, useContext, type ReactNode } from "react";
import type { AgentAttachment } from "@jagentdesk/protocol/messages";
import invariant from "tiny-invariant";
import { type WorkspaceTabTarget } from "@/workspace-tabs/model";
import { type WorkspaceFileOpenRequest } from "@/workspace/file-open";
import { type PaneHost } from "@/panels/panel-manifest";

export interface PaneContextValue {
  serverId: string;
  workspaceId: string;
  tabId: string;
  target: WorkspaceTabTarget;
  host?: PaneHost;
  /**
   * Sent with every message from this pane's composer, never shown in the user's bubble (the
   * device page sends its device context this way, ADR-0074 §3).
   */
  composerHiddenAttachments?: AgentAttachment[];
  /**
   * How an embedded pane shows its composer (plugin `AgentChat`, Paseo #9602): `hidden` drops it,
   * `message` is a text box and Send. Unset is the agent tab's own composer.
   */
  composerMode?: "chat" | "message" | "hidden";
  /** Replaces the composer's default placeholder. */
  composerPlaceholder?: string;
  fileNavigationRevision?: number;
  openTab: (target: WorkspaceTabTarget) => void;
  closeCurrentTab: () => void;
  retargetCurrentTab: (target: WorkspaceTabTarget) => void;
  openFileInWorkspace: (request: WorkspaceFileOpenRequest) => void;
  openImportSheet: () => void;
}

export interface PaneFocusContextValue {
  isWorkspaceFocused: boolean;
  isPaneFocused: boolean;
  isInteractive: boolean;
  focusPane: () => void;
}

const PaneContext = createContext<PaneContextValue | null>(null);
const PaneFocusContext = createContext<PaneFocusContextValue | null>(null);
const noopFocusPane = () => {};

export function createPaneFocusContextValue(input: {
  isWorkspaceFocused: boolean;
  isPaneFocused: boolean;
  onFocusPane?: () => void;
}): PaneFocusContextValue {
  return {
    isWorkspaceFocused: input.isWorkspaceFocused,
    isPaneFocused: input.isPaneFocused,
    isInteractive: input.isWorkspaceFocused && input.isPaneFocused,
    focusPane: input.onFocusPane ?? noopFocusPane,
  };
}

export function PaneProvider({
  value,
  children,
}: {
  value: PaneContextValue;
  children: ReactNode;
}) {
  return <PaneContext.Provider value={value}>{children}</PaneContext.Provider>;
}

export function PaneFocusProvider({
  value,
  children,
}: {
  value: PaneFocusContextValue;
  children: ReactNode;
}) {
  return <PaneFocusContext.Provider value={value}>{children}</PaneFocusContext.Provider>;
}

export function usePaneContext(): PaneContextValue {
  const value = useContext(PaneContext);
  invariant(value, "PaneContext is required");
  return value;
}

/** The host of the pane around this component, or null on a screen with no panes. */
export function usePaneHost(): PaneHost | null {
  const pane = useContext(PaneContext);
  return pane ? (pane.host ?? "main") : null;
}

export function usePaneFocus(): PaneFocusContextValue {
  const value = useContext(PaneFocusContext);
  invariant(value, "PaneFocusContext is required");
  return value;
}

/** The focus of the pane around this component, or null on a screen with no panes. */
export function useEnclosingPaneFocus(): PaneFocusContextValue | null {
  return useContext(PaneFocusContext);
}
