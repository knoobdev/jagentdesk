import type { DaemonClient } from "@jagentdesk/client/internal/daemon-client";
import React, { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Text } from "react-native";
import { PortalProvider } from "@gorhom/portal";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
// First, as the app does: the panels load the agent modules in the order their import cycle needs.
import { ensurePanelsRegistered } from "@/panels/register-panels";
import { CompactHeaderTitleSlot } from "@/components/gumloop-shell/compact-title-slot";
import { useSessionStore, type Agent } from "@/stores/session-store";
import type { WorkspaceTabDescriptor } from "@/screens/workspace/workspace-tabs-types";
import { i18n } from "@/i18n/i18next";
import { ActionRegistryProvider } from "@/actions";
import { createCoreRegistries } from "@/core-actions";
import { CompactWorkspaceHeaderTitle } from ".";
void i18n;

const SERVER_ID = "compact-header-server";
const WORKSPACE_ID = "workspace-hdc";
const TIMESTAMP = new Date("2026-12-07T09:00:00.000Z");

function agent(id: string, title: string): Agent {
  return {
    serverId: SERVER_ID,
    id,
    provider: "claude",
    status: "idle",
    activeTurn: null,
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    lastUserMessageAt: null,
    lastActivityAt: TIMESTAMP,
    capabilities: {
      supportsStreaming: true,
      supportsSessionPersistence: true,
      supportsDynamicModes: true,
      supportsMcpServers: true,
      supportsReasoningStream: true,
      supportsToolInvocations: true,
    },
    currentModeId: null,
    availableModes: [],
    pendingPermissions: [],
    persistence: null,
    runtimeInfo: undefined,
    lastUsage: undefined,
    lastError: null,
    title,
    cwd: "/tmp/hdc",
    model: null,
    controls: undefined,
    thinkingOptionId: undefined,
    requiresAttention: false,
    attentionReason: null,
    attentionTimestamp: null,
    archivedAt: null,
    parentAgentId: null,
    labels: {},
    projectPlacement: null,
  };
}

function agentTab(agentId: string): WorkspaceTabDescriptor {
  return {
    key: `agent_${agentId}`,
    tabId: `agent_${agentId}`,
    kind: "agent",
    target: { kind: "agent", agentId },
  };
}

const FIX_LOGIN = agentTab("fix-login");
const WRITE_DOCS = agentTab("write-docs");

let container: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  ensurePanelsRegistered();
  await page.viewport(390, 844);
  container = document.createElement("div");
  container.style.cssText = "width:390px;height:844px;display:flex;flex-direction:column";
  document.body.appendChild(container);
  root = createRoot(container);
  const session = useSessionStore.getState();
  session.initializeSession(SERVER_ID, null as unknown as DaemonClient);
  session.setAgents(
    SERVER_ID,
    new Map([
      ["fix-login", agent("fix-login", "Fix the login redirect")],
      ["write-docs", agent("write-docs", "Write the relay docs")],
    ]),
  );
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  useSessionStore.getState().clearSession(SERVER_ID);
});

const noop = () => {};
const SHELL_TITLE = <Text testID="shell-title">hdc</Text>;

/** The shell's top bar title slot, with the focused workspace portaling its switcher into it. */
async function renderHeader(input: {
  tabs: WorkspaceTabDescriptor[];
  activeTabKey: string;
  onSelect?: (key: string) => void;
  enabled?: boolean;
}) {
  // The app's root providers: the switcher's Combobox registers its overlay with the action
  // registries, and the shell's portal host sits inside them.
  const core = createCoreRegistries();
  const header: ReactNode = (
    <ActionRegistryProvider actions={core.actions} scopes={core.scopes}>
      <PortalProvider>
        <CompactHeaderTitleSlot fallback={SHELL_TITLE} />
        <CompactWorkspaceHeaderTitle
          enabled={input.enabled ?? true}
          title="hdc · main"
          tabs={input.tabs}
          activeTabKey={input.activeTabKey}
          normalizedServerId={SERVER_ID}
          normalizedWorkspaceId={WORKSPACE_ID}
          onSelectSwitcherTab={input.onSelect ?? noop}
          createTerminalDisabled={false}
          onCreateDraftTab={noop}
          onCreateTerminal={noop}
          onCopyResumeCommand={noop}
          onCopyAgentId={noop}
          onCopyTerminalId={noop}
          onCopyFilePath={noop}
          onReloadAgent={noop}
          onRenameTab={noop}
          onCloseTab={noop}
          onCloseTabsAbove={noop}
          onCloseTabsBelow={noop}
          onCloseOtherTabs={noop}
        />
      </PortalProvider>
    </ActionRegistryProvider>
  );
  await act(async () => root.render(header));
}

it("lists both agents from the title, marks the current one and switches on tap", async () => {
  const onSelect = vi.fn();
  await renderHeader({ tabs: [FIX_LOGIN, WRITE_DOCS], activeTabKey: FIX_LOGIN.key, onSelect });

  const trigger = page.getByTestId("workspace-tab-switcher-trigger");
  await expect.element(trigger).toBeVisible();
  await expect.element(page.getByTestId("compact-header-title")).toHaveTextContent("hdc · main");
  await expect
    .element(page.getByTestId("workspace-active-tab-label"))
    .toHaveTextContent("Fix the login redirect");
  // Icons are empty stubs under vitest, so the chevron is checked by presence, not size.
  await expect.element(page.getByTestId("workspace-tab-switcher-chevron")).toBeInTheDocument();
  // The workspace owns the title, so the shell's own title is gone.
  expect(document.querySelector('[data-testid="shell-title"]')).toBeNull();

  await trigger.click();
  const current = page.getByRole("option", { name: "Fix the login redirect", selected: true });
  const other = page.getByRole("option", { name: "Write the relay docs", selected: false });
  await expect.element(current).toBeVisible();
  await expect.element(other).toBeVisible();
  await expect.element(page.getByTestId("workspace-tab-switcher-new-agent")).toBeVisible();
  await expect.element(page.getByTestId("workspace-tab-switcher-new-terminal")).toBeVisible();

  await other.click();
  expect(onSelect).toHaveBeenCalledWith(WRITE_DOCS.key);
});

it("shows no chevron when the workspace has one tab", async () => {
  await renderHeader({ tabs: [FIX_LOGIN], activeTabKey: FIX_LOGIN.key });

  await expect.element(page.getByTestId("workspace-tab-switcher-trigger")).toBeVisible();
  await expect
    .element(page.getByTestId("workspace-active-tab-label"))
    .toHaveTextContent("Fix the login redirect");
  expect(document.querySelector('[data-testid="workspace-tab-switcher-chevron"]')).toBeNull();
});

it("gives the title back to the shell when the workspace is not focused", async () => {
  await renderHeader({ tabs: [FIX_LOGIN, WRITE_DOCS], activeTabKey: FIX_LOGIN.key });
  await expect.element(page.getByTestId("workspace-tab-switcher-trigger")).toBeVisible();

  await renderHeader({
    tabs: [FIX_LOGIN, WRITE_DOCS],
    activeTabKey: FIX_LOGIN.key,
    enabled: false,
  });
  await expect.element(page.getByTestId("shell-title")).toBeVisible();
  expect(document.querySelector('[data-testid="workspace-tab-switcher-trigger"]')).toBeNull();
});
