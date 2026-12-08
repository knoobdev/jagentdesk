import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ProviderSnapshotEntry } from "@jagentdesk/protocol/agent-types";
import React, { act, useCallback } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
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
import { TestActionRegistries } from "@/core-actions/test-utils/test-action-registries";

// Guard for mid-session provider switching (spec 40 §3 and §6, ADR-0057), on the real composer
// controls at a desktop and a phone width. An open agent's model menu lists every enabled
// provider grouped by provider, other providers read "Switch provider", a pick from another
// provider sends switch_agent_provider for the same agent, and a pick from the agent's own
// provider stays a plain model change. Lost once when an upstream picker change was ported.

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
  // Sheet lists draw nothing in the shared stub; a phone's search results are one.
  const { FlatList } = await import("react-native");
  return { ...actual, BottomSheetModal, BottomSheetFlatList: FlatList };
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
      <TestActionRegistries>
        <QueryClientProvider client={queryClient}>
          <ToastApiProvider api={toast}>
            <LiveAgentControls client={client} />
          </ToastApiProvider>
        </QueryClientProvider>
      </TestActionRegistries>,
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
    // The element's own text, without nested elements: a heading may draw "Claude · 2" as the
    // label plus a nested summary.
    const ownText = Array.from(element.childNodes)
      .filter((node) => node.nodeType === Node.TEXT_NODE)
      .map((node) => node.textContent ?? "")
      .join("")
      .trim();
    if (ownText === text) {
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
  // A row may lay its button beside the label rather than around it; the button carries the name.
  const label = element.textContent?.trim();
  const named = label
    ? document.querySelector<HTMLElement>(`[role="button"][aria-label="${label}"]`)
    : null;
  await act(async () => {
    (named ?? clickableOf(element)).click();
  });
}

const PROVIDER_LABELS = ["Claude", "Codex"];

/**
 * The menu's group for a provider: the widest element around its label that names no other
 * provider. Holds the provider row, and its models while it is open.
 */
function providerRowText(label: string): string {
  let element: HTMLElement | null = findText(label);
  if (!element) return "";
  const others = PROVIDER_LABELS.filter((other) => other !== label);
  while (element.parentElement) {
    const parentText = element.parentElement.textContent ?? "";
    if (others.some((other) => parentText.includes(other))) break;
    element = element.parentElement;
  }
  return element.textContent ?? "";
}

async function openModelMenu() {
  const trigger = await waitForText("Sonnet");
  await press(trigger);
}

/** On a phone the agent settings drawer opens first; its Model row leads to the model menu. */
async function openPhoneModelMenu() {
  await openModelMenu();
  await expect
    .poll(() => document.querySelector('[data-testid="agent-controls-model"]') ?? findText("Codex"))
    .not.toBeNull();
  const modelRow = document.querySelector<HTMLElement>('[data-testid="agent-controls-model"]');
  if (modelRow && !findText("Codex")) await press(modelRow);
}

/** The menu may open inside the agent's provider; its Back control leads to every provider. */
async function showProviders() {
  if (findText("Codex")) return;
  const back = document.querySelector<HTMLElement>('[aria-label="Back"]');
  if (back) await press(back);
}

/** Picks a model, opening its provider first unless the menu already lists the model. */
async function pickModel(providerLabel: string, modelLabel: string) {
  await showProviders();
  if (!findText(modelLabel)) {
    await press(await waitForText(providerLabel));
  }
  await press(await waitForText(modelLabel));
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

      await pickModel("Codex", "GPT-5.5");

      await expect
        .poll(() => vi.mocked(client.switchAgentProvider).mock.calls)
        .toEqual([[AGENT_ID, "codex", "gpt-5.5"]]);
      expect(client.setAgentModel).not.toHaveBeenCalled();
    });

    it("switches the same agent when another provider's model is picked from search", async () => {
      const client = mountLiveAgentControls();
      await layout.open();
      await showProviders();

      const search = document.querySelector<HTMLInputElement>("input");
      expect(search).not.toBeNull();
      await userEvent.fill(search as HTMLInputElement, "gpt");
      await press(await waitForText("GPT-5.5"));

      await expect
        .poll(() => vi.mocked(client.switchAgentProvider).mock.calls)
        .toEqual([[AGENT_ID, "codex", "gpt-5.5"]]);
      expect(client.setAgentModel).not.toHaveBeenCalled();
    });

    it("keeps a model of the agent's own provider a plain model change", async () => {
      const client = mountLiveAgentControls();
      await layout.open();

      await pickModel("Claude", "Opus");

      await expect
        .poll(() => vi.mocked(client.setAgentModel).mock.calls)
        .toEqual([[AGENT_ID, "opus"]]);
      expect(client.switchAgentProvider).not.toHaveBeenCalled();
    });
  });
}
