import type { DaemonClient } from "@jagentdesk/client/internal/daemon-client";
import type { ProviderSubagentDescriptorPayload } from "@jagentdesk/protocol/messages";
import { BotSchema, type Bot } from "@jagentdesk/protocol/bots/types";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React, { act, Component, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PortalProvider } from "@gorhom/portal";
import { KeyboardProvider } from "react-native-keyboard-controller";
import { CommandCenterProvider } from "@/command-center/provider";
import { HorizontalScrollProvider } from "@/contexts/horizontal-scroll-context";
import { SidebarCalloutProvider } from "@/contexts/sidebar-callout-context";
import { ToastProvider } from "@/contexts/toast-context";
import { KeyboardShiftProvider } from "@/keyboard/shift";
import { MobilePanelsProvider } from "@/mobile-panels/provider";
import { WindowChromeProvider } from "@/utils/desktop-window";
import { WindowLayoutProvider } from "@/window-layout";
// First, as the app does: the panels load the agent stream modules in the order their import
// cycle needs (`panels/embedded-agent-pane.browser.test.tsx` imports the agent panel first too).
import { ensurePanelsRegistered } from "@/panels/register-panels";
import { useSessionStore, type Agent } from "@/stores/session-store";
import { useProviderSubagentStore } from "@/subagents/provider-store";
import { ToolCallSheetProvider } from "@/components/tool-call-sheet";
import { SubagentLaunchMarker } from "@/subagents/launch-marker";
import { BotHomeConversation, BotHomePane } from "./home-pane";
import { useBotPanelStore } from "./panel-store";
import { TestActionRegistries } from "@/core-actions/test-utils/test-action-registries";

// App sources compile against the classic JSX runtime, which expects React on the global.
beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  ensurePanelsRegistered();
});

const SERVER_ID = "bot-home-chat-server";
const HOME_AGENT_ID = "bot-home-agent";
const TIMESTAMP = new Date("2026-11-30T09:00:00.000Z");

const BOT: Bot = BotSchema.parse({
  id: "bot-1",
  slug: "heocon",
  name: "heocon",
  identity: "Helps with the video platform",
  provider: "opencode",
  model: "test/model",
  modeId: "build",
  unattended: false,
  paused: false,
  lookAround: { enabled: false, intervalMinutes: 60 },
  schedules: [],
  homeAgentId: HOME_AGENT_ID,
  createdAt_ms: TIMESTAMP.getTime(),
  updatedAt_ms: TIMESTAMP.getTime(),
});

const HOME_AGENT: Agent = {
  serverId: SERVER_ID,
  id: HOME_AGENT_ID,
  provider: "opencode",
  status: "running",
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
  title: "Home Chat",
  cwd: "/tmp/bot-home",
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
  backgroundWork: { count: 1, runningCount: 1 },
};

function subagent(
  id: string,
  description: string,
  status: ProviderSubagentDescriptorPayload["status"],
  minute: number,
): ProviderSubagentDescriptorPayload {
  const at = new Date(TIMESTAMP.getTime() + minute * 60_000).toISOString();
  return {
    id,
    parentAgentId: HOME_AGENT_ID,
    provider: "opencode",
    title: "general",
    description,
    status,
    createdAt: at,
    updatedAt: at,
    toolCallId: `call-${id}`,
  };
}

/** OpenCode v2's `subagent` row for the failed builder, as the daemon maps it. */
const BUILDER_LAUNCH = {
  type: "sub_agent" as const,
  subAgentType: "general",
  description: "Build video-platform",
  childSessionId: "builder",
  log: "",
  actions: [],
};

class Boundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    return this.state.error ? (
      <span data-testid="boundary-error">{this.state.error.message}</span>
    ) : (
      this.props.children
    );
  }
}

/** The providers the app root puts around every screen, the bot page included. */
function AppRoot({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>
      <TestActionRegistries>
        <WindowLayoutProvider>
          <WindowChromeProvider>
            <KeyboardProvider>
              <KeyboardShiftProvider>
                <AppRuntime>{children}</AppRuntime>
              </KeyboardShiftProvider>
            </KeyboardProvider>
          </WindowChromeProvider>
        </WindowLayoutProvider>
      </TestActionRegistries>
    </QueryClientProvider>
  );
}

function AppRuntime({ children }: { children: ReactNode }) {
  return (
    <SidebarCalloutProvider>
      <ToastProvider>
        <CommandCenterProvider>
          <MobilePanelsProvider>
            <HorizontalScrollProvider>
              <PortalProvider>{children}</PortalProvider>
            </HorizontalScrollProvider>
          </MobilePanelsProvider>
        </CommandCenterProvider>
      </ToastProvider>
    </SidebarCalloutProvider>
  );
}

const queryClient = new QueryClient();

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement("div");
  container.style.width = "1000px";
  container.style.height = "800px";
  container.style.display = "flex";
  document.body.appendChild(container);
  root = createRoot(container);
  const session = useSessionStore.getState();
  session.initializeSession(SERVER_ID, null as unknown as DaemonClient);
  session.updateSessionServerInfo(SERVER_ID, {
    serverId: SERVER_ID,
    hostname: null,
    version: null,
    features: { providerSubagents: true },
  });
  session.setAgents(SERVER_ID, new Map([[HOME_AGENT_ID, HOME_AGENT]]));
  // The bot ran three subagents in parallel; one failed.
  useProviderSubagentStore
    .getState()
    .replaceList(SERVER_ID, HOME_AGENT_ID, [
      subagent("recon", "Recon Mobbin", "completed", 1),
      subagent("design", "Design the UI", "running", 2),
      subagent("builder", "Build video-platform", "failed", 3),
    ]);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  useSessionStore.getState().clearSession(SERVER_ID);
  useBotPanelStore.setState({ byBot: {} });
});

async function renderHomeChat(): Promise<void> {
  await act(async () => {
    root.render(
      <AppRoot>
        <Boundary>
          <BotHomeConversation serverId={SERVER_ID} bot={BOT} agentId={HOME_AGENT_ID} />
        </Boundary>
      </AppRoot>,
    );
  });
}

function byTestId(testId: string): HTMLElement | null {
  return document.querySelector(`[data-testid="${testId}"]`);
}

it("shows the agent chat's tracker rail over Home Chat: background work and subagents", async () => {
  await renderHomeChat();

  expect(byTestId("boundary-error")).toBeNull();
  expect(byTestId("composer-track-bar")).not.toBeNull();
  expect(byTestId("background-work")).not.toBeNull();
  const subagents = byTestId("subagents-track-header");
  expect(subagents).not.toBeNull();
  // Running and failed each get their own mark and count.
  expect(subagents?.textContent).toContain("1 failed");
});

it("opens a subagent from the rail as the centre's tab beside Home Chat, failed first", async () => {
  await renderHomeChat();

  await act(async () => {
    byTestId("subagents-track-header")?.click();
  });
  const rows = [...document.querySelectorAll('[role="menuitem"]')].filter((row) =>
    /Recon Mobbin|Design the UI|Build video-platform/.test(row.textContent ?? ""),
  );
  expect(
    rows.map(
      (row) => row.textContent?.match(/Recon Mobbin|Design the UI|Build video-platform/)?.[0],
    ),
  ).toEqual(["Build video-platform", "Design the UI", "Recon Mobbin"]);
  await act(async () => {
    (rows[0] as HTMLElement).click();
  });

  expect(useBotPanelStore.getState().byBot[BOT.id]?.openPane).toEqual({
    kind: "provider_subagent",
    parentAgentId: HOME_AGENT_ID,
    subagentId: "builder",
  });
});

const keepOpenedCall = () => null;

it('opens the matching subagent from a failed "Subagent" row in the Home Chat timeline', async () => {
  await act(async () => {
    root.render(
      <AppRoot>
        <Boundary>
          <BotHomePane serverId={SERVER_ID} bot={BOT} agentId={HOME_AGENT_ID}>
            {/* Rows sit inside the stream view, which provides the tool call sheet. */}
            <ToolCallSheetProvider findToolCall={keepOpenedCall}>
              <SubagentLaunchMarker
                serverId={SERVER_ID}
                parentAgentId={HOME_AGENT_ID}
                callId="call-builder"
                toolName="subagent"
                status="failed"
                error="401 Invalid credential"
                detail={BUILDER_LAUNCH}
              />
            </ToolCallSheetProvider>
          </BotHomePane>
        </Boundary>
      </AppRoot>,
    );
  });

  expect(byTestId("boundary-error")).toBeNull();
  const label = document.querySelector('[data-testid="tool-call-badge"] [role="link"]');
  expect(label?.textContent).toContain("general");
  await act(async () => {
    (label as HTMLElement).click();
  });

  expect(useBotPanelStore.getState().byBot[BOT.id]?.openPane).toEqual({
    kind: "provider_subagent",
    parentAgentId: HOME_AGENT_ID,
    subagentId: "builder",
  });
});
