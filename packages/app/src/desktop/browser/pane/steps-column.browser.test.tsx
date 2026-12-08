import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { View } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { page } from "vitest/browser";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ToastApi } from "@/components/toast-host";
import { ToastApiProvider } from "@/contexts/toast-context";
import { i18n } from "@/i18n/i18next";
import { useBrowserStore } from "@/desktop/browser/store";
import {
  BROWSER_STEPS_COLUMN_STORAGE_KEY,
  useBrowserStepsColumnStore,
} from "@/desktop/browser/steps-column-store";
import { clearResidentBrowserWebviewsForTests } from "@/desktop/browser/resident-webviews";
import { BrowserPane } from "./index.electron";
import { TestActionRegistries } from "@/core-actions/test-utils/test-action-registries";

/**
 * The "Agentic browser" steps column opens and closes at every pane width from one toolbar
 * button (spec 38 §4.5, user 2026-11-29). A wide pane remembers the choice per client; a pane
 * under 760 px starts closed and opens the steps over the page. The page lives on a permanent
 * webview surface outside the pane, so the surface has to follow the page area when the column
 * comes and goes, without a new webview (a new one is a reload).
 */

const BROWSER_ID = "steps-column-browser";
const SHOW = "Show browser steps";
const HIDE = "Hide browser steps";
const toast: ToastApi = { show: () => {}, copied: () => {}, error: () => {} };

const mounted: Array<{ root: Root; container: HTMLDivElement }> = [];

beforeAll(async () => {
  await page.viewport(1280, 800);
});

beforeEach(async () => {
  // App sources compile against the classic JSX runtime, which expects React on the global.
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  // The pane only mounts its webview inside the desktop app; a bridge with a browser profile is
  // what the Electron preload provides.
  vi.stubGlobal("jagentdeskDesktop", {
    browser: {
      profilePartition: "persist:steps-column-test",
      registerAttachedBrowser: async () => {},
    },
  });
  await i18n.changeLanguage("en");
  await AsyncStorage.removeItem(BROWSER_STEPS_COLUMN_STORAGE_KEY);
  useBrowserStepsColumnStore.setState({ open: true });
  useBrowserStore
    .getState()
    .ensureBrowser({ browserId: BROWSER_ID, url: "http://127.0.0.1:1/page", title: "Steps page" });
});

afterEach(async () => {
  for (const entry of mounted.splice(0)) {
    act(() => entry.root.unmount());
    entry.container.remove();
  }
  clearResidentBrowserWebviewsForTests();
  useBrowserStore.getState().removeBrowser(BROWSER_ID);
  await AsyncStorage.removeItem(BROWSER_STEPS_COLUMN_STORAGE_KEY);
  vi.unstubAllGlobals();
});

const PANE_FRAMES = {
  wide: { width: 1000, height: 600 },
  narrow: { width: 600, height: 600 },
} as const;

function renderPane(size: keyof typeof PANE_FRAMES) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() =>
    root.render(
      <TestActionRegistries>
        <ToastApiProvider api={toast}>
          <View style={PANE_FRAMES[size]}>
            <BrowserPane
              browserId={BROWSER_ID}
              serverId="steps-column-server"
              workspaceId="steps-column-workspace"
              cwd={null}
            />
          </View>
        </ToastApiProvider>
      </TestActionRegistries>,
    ),
  );
  mounted.push({ root, container });
  return { root, container };
}

function toggleButton(label: string): HTMLElement | null {
  const element = document.querySelector(`[role="button"][aria-label="${label}"]`);
  return element instanceof HTMLElement ? element : null;
}

function stepsPanel(): HTMLElement | null {
  const element = document.querySelector('[data-testid="browser-steps-panel"]');
  return element instanceof HTMLElement ? element : null;
}

function pageClip(): HTMLElement {
  const element = document.querySelector(`[data-testid="browser-webview-clip-${BROWSER_ID}"]`);
  if (!(element instanceof HTMLElement)) throw new Error("page area did not render");
  return element;
}

function pageSurface(): HTMLElement {
  const element = document.querySelector(`[data-jagentdesk-browser-surface="${BROWSER_ID}"]`);
  if (!(element instanceof HTMLElement)) throw new Error("page surface missing");
  return element;
}

function pageWebview(): HTMLElement {
  const webview = pageSurface().querySelector("webview");
  if (!(webview instanceof HTMLElement)) throw new Error("webview missing");
  return webview;
}

/** The surface covers the page area the pane lays out (same rounding as presentBrowserWebview). */
async function expectSurfaceOverPageArea() {
  await vi.waitFor(() => {
    const clip = pageClip().getBoundingClientRect();
    const surface = pageSurface();
    expect(surface.getAttribute("aria-hidden")).toBe("false");
    expect(surface.style.left).toBe(`${Math.ceil(clip.left)}px`);
    expect(surface.style.width).toBe(`${Math.floor(clip.right) - Math.ceil(clip.left)}px`);
  });
}

async function press(label: string) {
  const button = await vi.waitFor(() => {
    const found = toggleButton(label);
    if (!found) throw new Error(`no "${label}" button`);
    return found;
  });
  act(() => button.click());
}

async function storedOpen(): Promise<unknown> {
  const raw = await vi.waitFor(async () => {
    const value = await AsyncStorage.getItem(BROWSER_STEPS_COLUMN_STORAGE_KEY);
    if (value === null) throw new Error("not stored yet");
    return value;
  });
  return (JSON.parse(raw) as { state: { open: unknown } }).state.open;
}

describe("browser steps column", () => {
  it("closes and reopens in a wide pane and the page surface follows without a new webview", async () => {
    renderPane("wide");
    await vi.waitFor(() => expect(stepsPanel()).not.toBeNull());
    expect(toggleButton(HIDE)).not.toBeNull();
    await expectSurfaceOverPageArea();
    const webview = pageWebview();
    const src = webview.getAttribute("src");
    const widthWithColumn = pageClip().getBoundingClientRect().width;

    await press(HIDE);
    await vi.waitFor(() => expect(stepsPanel()).toBeNull());
    expect(toggleButton(SHOW)).not.toBeNull();
    // Closed: the page takes the pane's full width.
    await vi.waitFor(() =>
      expect(pageClip().getBoundingClientRect().width).toBeGreaterThan(widthWithColumn + 200),
    );
    expect(Math.round(pageClip().getBoundingClientRect().width)).toBe(1000);
    await expectSurfaceOverPageArea();
    expect(pageWebview()).toBe(webview);
    expect(webview.getAttribute("src")).toBe(src);
    expect(await storedOpen()).toBe(false);

    await press(SHOW);
    await vi.waitFor(() => expect(stepsPanel()).not.toBeNull());
    await vi.waitFor(() =>
      expect(pageClip().getBoundingClientRect().width).toBeCloseTo(widthWithColumn, 0),
    );
    await expectSurfaceOverPageArea();
    expect(pageWebview()).toBe(webview);
    expect(webview.getAttribute("src")).toBe(src);
    expect(await storedOpen()).toBe(true);
  });

  it("remembers a closed column for the next pane on this client", async () => {
    const first = renderPane("wide");
    await vi.waitFor(() => expect(stepsPanel()).not.toBeNull());
    await press(HIDE);
    expect(await storedOpen()).toBe(false);
    act(() => first.root.unmount());

    // A fresh start: the store comes back from storage, not from memory. Resetting the memory
    // writes the default through, so put the stored choice back before rehydrating.
    const stored = await AsyncStorage.getItem(BROWSER_STEPS_COLUMN_STORAGE_KEY);
    useBrowserStepsColumnStore.setState({ open: true });
    await AsyncStorage.setItem(BROWSER_STEPS_COLUMN_STORAGE_KEY, stored ?? "");
    await useBrowserStepsColumnStore.persist.rehydrate();
    expect(useBrowserStepsColumnStore.getState().open).toBe(false);

    renderPane("wide");
    await vi.waitFor(() => expect(toggleButton(SHOW)).not.toBeNull());
    expect(stepsPanel()).toBeNull();
    await expectSurfaceOverPageArea();
  });

  it("starts closed under 760 px and opens the steps over the page", async () => {
    renderPane("narrow");
    await vi.waitFor(() => expect(toggleButton(SHOW)).not.toBeNull());
    expect(stepsPanel()).toBeNull();
    await expectSurfaceOverPageArea();
    const surfaceBefore = { left: pageSurface().style.left, width: pageSurface().style.width };
    expect(Math.round(pageClip().getBoundingClientRect().width)).toBe(600);

    await press(SHOW);
    await vi.waitFor(() => expect(stepsPanel()).not.toBeNull());
    expect(toggleButton(HIDE)).not.toBeNull();
    // Over the page: the page keeps its width and its surface stays where it was.
    expect(Math.round(pageClip().getBoundingClientRect().width)).toBe(600);
    expect({ left: pageSurface().style.left, width: pageSurface().style.width }).toEqual(
      surfaceBefore,
    );
    // The narrow pane's open panel is not the wide column's remembered choice.
    expect(useBrowserStepsColumnStore.getState().open).toBe(true);

    await press(HIDE);
    await vi.waitFor(() => expect(stepsPanel()).toBeNull());
  });
});
