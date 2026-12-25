import React, { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { View } from "react-native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ToastApi } from "@/components/toast-host";
import { ToastApiProvider } from "@/contexts/toast-api-context";
import { i18n } from "@/i18n/i18next";
import { LongOutputTail } from "./output";
import { ToolCallLongText } from "./tool-call-long-text";
import type { ToolCallTextPart } from "./tool-call-parts";

// App sources compile against the classic JSX runtime, which expects React on the global.
beforeEach(() => vi.stubGlobal("React", React));

/** The tallest text an older iPhone still draws: 8,192 px at three pixels to a point. */
const TALLEST_TEXT = 8_192 / 3;
const PHONE = { width: 390, height: 600, display: "flex" } as const;
const toast: ToastApi = { show: () => () => {}, copied: () => {}, error: () => {} };
const mounted: Array<{ root: Root; container: HTMLDivElement }> = [];

function mount(node: ReactNode): HTMLDivElement {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() =>
    root.render(
      <ToastApiProvider api={toast}>
        <View style={PHONE}>{node}</View>
      </ToastApiProvider>,
    ),
  );
  mounted.push({ root, container });
  return container;
}

afterEach(() => {
  for (const { root, container } of mounted.splice(0)) {
    act(() => root.unmount());
    container.remove();
  }
});

async function settle(): Promise<void> {
  for (let frame = 0; frame < 6; frame += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
  }
}

function scroller(container: HTMLElement): HTMLElement {
  const found = [...container.querySelectorAll<HTMLElement>("*")].find(
    (element) =>
      element.scrollHeight > element.clientHeight + 1 &&
      ["auto", "scroll"].includes(getComputedStyle(element).overflowY),
  );
  if (!found) throw new Error("nothing scrolls");
  return found;
}

/** The mounted texts, tallest first. */
function textHeights(container: HTMLElement): number[] {
  return [...container.querySelectorAll<HTMLElement>("[data-pmono]")]
    .map((element) => element.offsetHeight)
    .toSorted((a, b) => b - a);
}

async function scrollToEnd(container: HTMLElement): Promise<void> {
  const list = scroller(container);
  let height = -1;
  while (height !== list.scrollHeight) {
    height = list.scrollHeight;
    act(() => {
      list.scrollTop = list.scrollHeight;
      list.dispatchEvent(new Event("scroll"));
    });
    await settle();
  }
}

const rows = (count: number) => Array.from({ length: count }, (_, i) => `row ${i} of output`);
const shell = (output: string): ToolCallTextPart[] => [
  { key: "shell", text: `./scan.sh\n\n${output}`, prompt: true },
];

describe("ToolCallLongText", () => {
  beforeEach(async () => {
    if (!i18n.isInitialized) await i18n.init();
    await i18n.changeLanguage("en");
  });

  it.each([
    ["many lines", `${rows(1_258).join("\n")}\nTHE END`],
    ["one very wide line", `${"abcdefghi ".repeat(2_087)}THE END`],
  ])("fills a sheet with %s, in texts a phone can draw", async (_name, output) => {
    const container = mount(<ToolCallLongText parts={shell(output)} maxHeight={undefined} />);
    await settle();

    expect(container.textContent).toContain("$ ./scan.sh");
    expect(container.textContent).not.toContain("THE END");
    expect(textHeights(container)[0]).toBeLessThan(TALLEST_TEXT);

    await scrollToEnd(container);
    expect(container.textContent).toContain("THE END");
    expect(textHeights(container)[0]).toBeLessThan(TALLEST_TEXT);
  });

  it("stays as tall as its row allows and mounts more as the reader scrolls", async () => {
    const output = `${rows(1_258).join("\n")}\nTHE END`;
    const container = mount(<ToolCallLongText parts={shell(output)} maxHeight={200} />);
    await settle();

    expect(scroller(container).clientHeight).toBe(200);
    expect(textHeights(container)).toHaveLength(4);

    await scrollToEnd(container);
    expect(container.textContent).toContain("THE END");
  });

  it("names the parts of a detail that has several", async () => {
    const container = mount(
      <ToolCallLongText
        parts={[
          { key: "in", title: "Input", text: "{}" },
          { key: "error", title: "Error", text: rows(200).join("\n"), tone: "error" },
        ]}
        maxHeight={undefined}
      />,
    );
    await settle();
    expect(container.textContent).toMatch(/^Input\{\}Errorrow 0 of output/);
  });
});

describe("LongOutputTail", () => {
  it("opens on the last lines and mounts earlier ones on request", async () => {
    const output = `THE START\n${rows(1_258).join("\n")}\nTHE END`;
    const container = mount(<LongOutputTail text={output} style={null} />);
    await settle();
    expect(container.textContent).toContain("THE END");
    expect(container.textContent).not.toContain("THE START");

    const more = () => container.querySelector<HTMLElement>('[data-testid="long-output-more"]');
    for (let press = 0; more() && press < 10; press += 1) {
      act(() => more()?.click());
    }
    expect(more()).toBeNull();
    expect(container.textContent).toMatch(/^THE START\nrow 0 of output/);
  });
});
