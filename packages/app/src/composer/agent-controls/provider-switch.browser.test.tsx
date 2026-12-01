import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ProviderSnapshotEntry } from "@jagentdesk/protocol/agent-types";
import React, { act, useCallback } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { ModelBrowserSwitchFromContext } from "@/components/model-browser";
import type { ToastApi } from "@/components/toast-host";
import { ToastApiProvider } from "@/contexts/toast-api-context";
import { i18n as testI18n } from "@/i18n/i18next";
import { ControlledAgentControls } from "./index";
import {
  applyLiveAgentModelPick,
  buildLiveAgentModelSelectorProviders,
  resolveLiveAgentSwitchFrom,
  type LiveAgentModelPickClient,
} from "./provider-switch";

// Guard for mid-session provider switching (spec 40 §3 and §6, ADR-0057), on the real composer
// controls at a desktop and a phone width. An open agent's model menu lists every enabled
// provider grouped by provider, other providers read "Switch provider", a pick from another
// provider sends switch_agent_provider for the same agent, and a pick from the agent's own
// provider stays a plain model change. Lost once when a Paseo picker change was ported.

void testI18n;

// Unistyles is stubbed in tests, so the phone layout is selected here rather than by width.
const formFactor = vi.hoisted(() => ({ compact: false }));
vi.mock("@/constants/layout", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/constants/layout")>()),
  useIsCompactFormFactor: () => formFactor.compact,
}));

// The shared stub draws no sheet. Phones show the model menu in one, so draw its content once
// presented, as Gorhom does.
vi.mock("@gorhom/bottom-sheet", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  const { createElement, forwardRef, useImperativeHandle, useState } = await import("react");
  const BottomSheetModal = forwardRef<
    unknown,
    { children?: React.ReactNode; onDismiss?: () => void }
  >(function BottomSheetModal({ children, onDismiss }, ref) {
    const [presented, setPresented] = useState(false);
    useImperativeHandle(ref, () => ({
      present: () => setPresented(true),
      dismiss: () => {
        setPresented(false);
        onDismiss?.();
      },
      close: () => setPresented(false),
      snapToIndex: () => {},
      expand: () => {},
      collapse: () => {},
      forceClose: () => setPresented(false),
    }));
    return presented ? createElement("div", { "data-testid": "phone-sheet" }, children) : null;
  });
  return { ...actual, BottomSheetModal };
});

const SWITCH_PROVIDER = "Switch provider";
const AGENT_ID = "agent-switch-guard";

const entries: ProviderSnapshotEntry[] = [
  {
    provider: "claude",
    label: "Claude",
    status: "ready",
    enabled: true,
    models: [
      { provider: "claude", id: "sonnet", label: "Sonnet", isDefault: true },
      { provider: "claude", id: "opus", label: "Opus" },
    ],
  },
  {
    provider: "codex",
    label: "Codex",
    status: "ready",
    enabled: true,
    models: [{ provider: "codex", id: "gpt-5.5", label: "GPT-5.5", isDefault: true }],
  },
];

const toast = { error: vi.fn(), show: vi.fn() } as unknown as ToastApi;
const mounted: { root: Root; container: HTMLDivElement }[] = [];

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});

afterEach(() => {
  for (const entry of mounted.splice(0)) {
    act(() => entry.root.unmount());
    entry.container.remove();
  }
  document.body.innerHTML = "";
});

const liveAgentProviders =
  buildLiveAgentModelSelectorProviders({
    canSwitchProvider: true,
    agentProvider: "claude",
    snapshotEntries: entries,
    agentSnapshotEntry: entries[0],
  }) ?? [];
const liveAgentSwitchFrom = resolveLiveAgentSwitchFrom(true, "claude");

function LiveAgentControls({ client }: { client: LiveAgentModelPickClient }) {
  const handleSelectModel = useCallback(
    (modelId: string) => void client.setAgentModel(AGENT_ID, modelId),
    [client],
  );
  const handleSelectProviderAndModel = useCallback(
    (provider: string, modelId: string) =>
      void applyLiveAgentModelPick({
        client,
        agentId: AGENT_ID,
        agentProvider: "claude",
        provider,
        modelId,
      }),
    [client],
  );
  return (
    <ModelBrowserSwitchFromContext.Provider value={liveAgentSwitchFrom}>
      <ControlledAgentControls
        provider="claude"
        selectedModelId="sonnet"
        modelSelectorProviders={liveAgentProviders}
        onSelectModel={handleSelectModel}
        onSelectProviderAndModel={handleSelectProviderAndModel}
      />
    </ModelBrowserSwitchFromContext.Provider>
  );
}

function createRecordingClient(): LiveAgentModelPickClient {
  return {
    setAgentModel: vi.fn(async () => {}),
    switchAgentProvider: vi.fn(async () => {}),
  };
}

function mountLiveAgentControls() {
  const client = createRecordingClient();
  const container = document.createElement("div");
  container.style.width = "100%";
  document.body.appendChild(container);
  const root = createRoot(container);
  const queryClient = new QueryClient();
  act(() =>
    root.render(
      <QueryClientProvider client={queryClient}>
        <ToastApiProvider api={toast}>
          <LiveAgentControls client={client} />
        </ToastApiProvider>
      </QueryClientProvider>,
    ),
  );
  mounted.push({ root, container });
  return client;
}

function findText(text: string): HTMLElement | null {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
  let match: HTMLElement | null = null;
  while (walker.nextNode()) {
    const element = walker.currentNode as HTMLElement;
    if (element.children.length === 0 && element.textContent?.trim() === text) {
      match = element;
    }
  }
  return match;
}

function textIncludes(fragment: string): boolean {
  return (document.body.textContent ?? "").includes(fragment);
}

async function waitForText(text: string): Promise<HTMLElement> {
  try {
    await expect.poll(() => findText(text), { timeout: 5000 }).not.toBeNull();
  } catch (error) {
    console.log(`Menu text while waiting for ${text}:`, JSON.stringify(document.body.innerText));
    throw error;
  }
  return findText(text) as HTMLElement;
}

function clickableOf(element: HTMLElement): HTMLElement {
  return (element.closest('[role="button"],[role="option"],[role="menuitem"],button') ??
    element) as HTMLElement;
}

async function press(element: HTMLElement) {
  await act(async () => {
    clickableOf(element).click();
  });
}

/** The row that names a provider, as the menu groups models under it. */
function providerRowText(label: string): string {
  const element = findText(label);
  return element ? (clickableOf(element).textContent ?? "") : "";
}

async function openModelMenu() {
  const trigger = await waitForText("Sonnet");
  await press(trigger);
}

/** On a phone the composer sheet opens first; its model row leads to the model menu. */
async function openPhoneModelMenu() {
  await openModelMenu();
  if (!findText("Codex")) {
    const modelRow = await waitForText("Sonnet");
    await press(modelRow);
  }
}

/** The menu may open inside the agent's provider; its Back control leads to every provider. */
async function showProviders() {
  if (findText("Codex")) return;
  const back = document.querySelector<HTMLElement>('[aria-label="Back"]');
  if (back) await press(back);
}

async function openProvider(label: string) {
  await showProviders();
  const row = await waitForText(label);
  await press(row);
}

for (const layout of [
  { name: "desktop", width: 1440, height: 900, compact: false, open: openModelMenu },
  { name: "phone", width: 390, height: 844, compact: true, open: openPhoneModelMenu },
]) {
  describe(`live agent model menu on ${layout.name}`, () => {
    beforeEach(async () => {
      formFactor.compact = layout.compact;
      await page.viewport(layout.width, layout.height);
    });

    it("groups every enabled provider and labels the other provider Switch provider", async () => {
      mountLiveAgentControls();
      await layout.open();
      await showProviders();

      expect(document.querySelector('[data-testid="phone-sheet"]') !== null).toBe(layout.compact);
      await waitForText("Claude");
      await waitForText("Codex");
      expect(textIncludes(SWITCH_PROVIDER)).toBe(true);
      expect(providerRowText("Codex")).toContain(SWITCH_PROVIDER);
      expect(providerRowText("Claude")).not.toContain(SWITCH_PROVIDER);
    });

    it("switches the same agent to another provider's model", async () => {
      const client = mountLiveAgentControls();
      await layout.open();

      await openProvider("Codex");
      await press(await waitForText("GPT-5.5"));

      await expect
        .poll(() => vi.mocked(client.switchAgentProvider).mock.calls)
        .toEqual([[AGENT_ID, "codex", "gpt-5.5"]]);
      expect(client.setAgentModel).not.toHaveBeenCalled();
    });

    it("keeps a model of the agent's own provider a plain model change", async () => {
      const client = mountLiveAgentControls();
      await layout.open();

      await openProvider("Claude");
      await press(await waitForText("Opus"));

      await expect
        .poll(() => vi.mocked(client.setAgentModel).mock.calls)
        .toEqual([[AGENT_ID, "opus"]]);
      expect(client.switchAgentProvider).not.toHaveBeenCalled();
    });
  });
}
