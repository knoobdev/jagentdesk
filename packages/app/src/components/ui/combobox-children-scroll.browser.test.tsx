import React, { act, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { FlatList, Text, View } from "react-native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { ActionRegistryProvider } from "@/actions";
import { createCoreRegistries } from "@/core-actions";
import { Combobox, type ComboboxOption } from "./combobox";

// The desktop popover is what this covers; the compact sheet has its own scroll owner.
beforeEach(async () => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  await page.viewport(1440, 900);
});

const mounted: { root: Root; container: HTMLDivElement }[] = [];

afterEach(() => {
  for (const entry of mounted.splice(0)) {
    act(() => entry.root.unmount());
    entry.container.remove();
  }
});

const ROWS = Array.from({ length: 60 }, (_, index) => `Model ${index + 1}`);
const FIXED_HEIGHT = 300;
const ROW_HEIGHT = 40;

const NO_OPTIONS: ComboboxOption[] = [];
const HEADER = { title: "Models" };
const containerStyle = { padding: 16 };
const anchorStyle = { width: 120, height: 24 };
const rowStyle = { height: ROW_HEIGHT };
const listStyle = { flex: 1 };

function noop() {}

function keyExtractor(row: string): string {
  return row;
}

function renderRow({ item }: { item: string }) {
  return <Text style={rowStyle}>{item}</Text>;
}

function Picker({ childrenScrollEnabled }: { childrenScrollEnabled: boolean }) {
  const anchorRef = useRef<View>(null);
  return (
    <View style={containerStyle}>
      <View ref={anchorRef} collapsable={false} style={anchorStyle} />
      <Combobox
        options={NO_OPTIONS}
        value=""
        onSelect={noop}
        open
        onOpenChange={noop}
        anchorRef={anchorRef}
        desktopMinWidth={320}
        desktopFixedHeight={FIXED_HEIGHT}
        desktopChildrenScrollEnabled={childrenScrollEnabled}
        header={HEADER}
      >
        <FlatList
          data={ROWS}
          keyExtractor={keyExtractor}
          renderItem={renderRow}
          style={listStyle}
          testID="owned-scroll-list"
        />
      </Combobox>
    </View>
  );
}

async function renderPicker(childrenScrollEnabled: boolean) {
  const container = document.createElement("div");
  container.style.cssText = "position:relative;width:1200px;height:800px";
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted.push({ root, container });
  await act(async () => {
    // Combobox registers its overlay with the action registries, as under the app's root providers.
    const core = createCoreRegistries();
    root.render(
      <ActionRegistryProvider actions={core.actions} scopes={core.scopes}>
        <Picker childrenScrollEnabled={childrenScrollEnabled} />
      </ActionRegistryProvider>,
    );
  });
  // Floating UI positions and measures across a few frames.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 100));
  });
}

function findList(): HTMLElement {
  const list = document.querySelector<HTMLElement>('[data-testid="owned-scroll-list"]');
  if (!list) throw new Error("owned-scroll-list was not rendered");
  return list;
}

function findPopover(): HTMLElement {
  const popover = document.querySelector<HTMLElement>('[data-testid="combobox-desktop-container"]');
  if (!popover) throw new Error("desktop popover was not rendered");
  return popover;
}

describe("Combobox desktop children that own their scrolling", () => {
  it("bounds the child list inside the fixed-height popover so it scrolls to its end", async () => {
    await renderPicker(false);
    const list = findList();

    expect(findPopover().getBoundingClientRect().height).toBeLessThanOrEqual(FIXED_HEIGHT + 2);
    expect(list.clientHeight).toBeGreaterThan(0);
    expect(list.clientHeight).toBeLessThan(FIXED_HEIGHT);
    expect(list.scrollHeight).toBeGreaterThan(list.clientHeight);

    // The virtualized list renders more rows as it scrolls; keep scrolling to the end.
    const atEnd = () =>
      list.scrollHeight === ROWS.length * ROW_HEIGHT &&
      list.scrollTop === list.scrollHeight - list.clientHeight;
    for (let step = 0; step < 20 && !atEnd(); step += 1) {
      await act(async () => {
        list.scrollTop = list.scrollHeight;
        list.dispatchEvent(new Event("scroll"));
        await new Promise((resolve) => setTimeout(resolve, 50));
      });
    }
    expect(list.scrollHeight).toBe(ROWS.length * ROW_HEIGHT);
    expect(list.scrollTop).toBe(list.scrollHeight - list.clientHeight);
  });

  it("lets the popover's own scroll view scroll children that do not own scrolling", async () => {
    await renderPicker(true);
    const list = findList();

    expect(findPopover().getBoundingClientRect().height).toBeLessThanOrEqual(FIXED_HEIGHT + 2);
    // The child lays out at full height; the popover's ScrollView is the scroller.
    expect(list.clientHeight).toBeGreaterThan(FIXED_HEIGHT);
  });
});
