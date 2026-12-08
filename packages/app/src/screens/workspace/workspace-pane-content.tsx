import type { PaneHost } from "@/panels/panel-manifest";
import React, { useMemo, type ComponentType } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import invariant from "tiny-invariant";
import { RenderErrorBoundary } from "@/components/render-error-boundary";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  createPaneFocusContextValue,
  PaneFocusProvider,
  PaneProvider,
  type PaneContextValue,
} from "@/panels/pane-context";
import { useStableEvent } from "@/hooks/use-stable-event";
import { getPanelRegistration } from "@/panels/panel-registry";
import { ensurePanelsRegistered } from "@/panels/register-panels";
import type { WorkspaceTabDescriptor } from "@/screens/workspace/workspace-tabs-types";
import { RenderProfile } from "@/utils/render-profiler";
import type { WorkspaceFileOpenRequest } from "@/workspace/file-open";

export interface WorkspacePaneContentModel {
  key: string;
  Component: ComponentType;
  paneContextValue: PaneContextValue;
}

export interface BuildWorkspacePaneContentModelInput {
  tab: WorkspaceTabDescriptor;
  host?: PaneHost;
  normalizedServerId: string;
  normalizedWorkspaceId: string;
  fileNavigationRevision?: number;
  onOpenTab: (target: WorkspaceTabDescriptor["target"]) => void;
  onCloseCurrentTab: () => void;
  onRetargetCurrentTab: (target: WorkspaceTabDescriptor["target"]) => void;
  onOpenWorkspaceFile: (request: WorkspaceFileOpenRequest) => void;
  onOpenImportSheet: () => void;
}

export function buildWorkspacePaneContentModel({
  tab,
  host = "main",
  normalizedServerId,
  normalizedWorkspaceId,
  fileNavigationRevision,
  onOpenTab,
  onCloseCurrentTab,
  onRetargetCurrentTab,
  onOpenWorkspaceFile,
  onOpenImportSheet,
}: BuildWorkspacePaneContentModelInput): WorkspacePaneContentModel {
  // The model is built while rendering, before any panel UI has mounted, so registration
  // cannot wait on the tab switcher (it is portal-gated and only renders while focused).
  ensurePanelsRegistered();
  const registration = getPanelRegistration(tab.kind);
  invariant(registration, `No panel registration for kind: ${tab.kind}`);
  return {
    key: `${normalizedServerId}:${normalizedWorkspaceId}:${tab.tabId}`,
    Component: registration.component,
    paneContextValue: {
      host,
      serverId: normalizedServerId,
      workspaceId: normalizedWorkspaceId,
      tabId: tab.tabId,
      target: tab.target,
      fileNavigationRevision,
      openTab: onOpenTab,
      closeCurrentTab: onCloseCurrentTab,
      retargetCurrentTab: onRetargetCurrentTab,
      openFileInWorkspace: onOpenWorkspaceFile,
      openImportSheet: onOpenImportSheet,
    },
  };
}

export interface WorkspacePaneContentProps {
  content: WorkspacePaneContentModel;
  isWorkspaceFocused: boolean;
  isPaneFocused: boolean;
  onFocusPane?: () => void;
}

function logPanelRenderError(error: unknown, componentStack: string | null | undefined): void {
  console.error("[WorkspacePanel] Render failed", error, componentStack);
}

function renderPanelError(error: string, retry: () => void) {
  return <PanelRenderError error={error} onRetry={retry} />;
}

function PanelRenderError({ error, onRetry }: { error: string; onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <View style={styles.renderError} testID="panel-render-error">
      <Alert variant="error" title={t("panels.renderError.title")} description={error}>
        <Button variant="outline" size="sm" onPress={onRetry} testID="panel-render-error-retry">
          {t("common.actions.retry")}
        </Button>
      </Alert>
    </View>
  );
}

/**
 * Mounts one panel with its pane context. A render error stays inside the panel, so every host
 * (explorer, split pane, compact center, sheet) keeps the rest of the app alive.
 */
export function WorkspacePaneContent({
  content,
  isWorkspaceFocused,
  isPaneFocused,
  onFocusPane,
}: WorkspacePaneContentProps) {
  const { Component, key, paneContextValue } = content;
  const openTab = useStableEvent(paneContextValue.openTab);
  const closeCurrentTab = useStableEvent(paneContextValue.closeCurrentTab);
  const retargetCurrentTab = useStableEvent(paneContextValue.retargetCurrentTab);
  const openFileInWorkspace = useStableEvent(paneContextValue.openFileInWorkspace);
  const openImportSheet = useStableEvent(paneContextValue.openImportSheet);
  const stablePaneContextValue = useMemo(
    () => ({
      host: paneContextValue.host,
      serverId: paneContextValue.serverId,
      workspaceId: paneContextValue.workspaceId,
      tabId: paneContextValue.tabId,
      target: paneContextValue.target,
      fileNavigationRevision: paneContextValue.fileNavigationRevision,
      openTab,
      closeCurrentTab,
      retargetCurrentTab,
      openFileInWorkspace,
      openImportSheet,
    }),
    [
      closeCurrentTab,
      openFileInWorkspace,
      openImportSheet,
      openTab,
      paneContextValue.host,
      paneContextValue.serverId,
      paneContextValue.fileNavigationRevision,
      paneContextValue.tabId,
      paneContextValue.target,
      paneContextValue.workspaceId,
      retargetCurrentTab,
    ],
  );
  const paneFocusValue = useMemo(
    () =>
      createPaneFocusContextValue({
        isWorkspaceFocused,
        isPaneFocused,
        onFocusPane,
      }),
    [isPaneFocused, isWorkspaceFocused, onFocusPane],
  );

  return (
    <RenderProfile
      id={`WorkspacePaneContent:${paneContextValue.target.kind}:${paneContextValue.tabId}`}
    >
      <PaneProvider value={stablePaneContextValue}>
        <PaneFocusProvider value={paneFocusValue}>
          <RenderErrorBoundary
            resetKeys={[key, paneContextValue.target]}
            onError={logPanelRenderError}
            renderError={renderPanelError}
          >
            <Component key={key} />
          </RenderErrorBoundary>
        </PaneFocusProvider>
      </PaneProvider>
    </RenderProfile>
  );
}

const styles = StyleSheet.create((theme) => ({
  renderError: {
    padding: theme.spacing[4],
  },
}));
