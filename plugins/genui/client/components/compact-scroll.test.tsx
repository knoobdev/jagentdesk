// Renders Tabs with the real List and item comments. react-native and the
// Paseo client modules are stubbed with plain host elements.
import React from "react";
import TestRenderer, { act, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => {
  const host = (name: string) =>
    function HostComponent(props: Record<string, unknown>) {
      return React.createElement(name, props);
    };
  return {
    View: host("View"),
    Text: host("Text"),
    Pressable: host("Pressable"),
    ScrollView: host("ScrollView"),
    Image: host("Image"),
    StyleSheet: { hairlineWidth: 1, create: <T,>(styles: T) => styles, flatten: (style: unknown) => style },
    Platform: { OS: "ios", select: (choices: Record<string, unknown>) => choices.ios ?? choices.default },
  };
});
vi.mock("@jagentdesk/plugin/client/react-native", () => ({
  Icon: () => null,
  Modal: () => null,
  TextInput: (props: Record<string, unknown>) => React.createElement("TextInput", props),
  copyText: () => undefined,
  useToast: () => ({ show: () => undefined }),
}));
vi.mock("@jagentdesk/plugin/client/ui", () => ({ ExternalLink: () => null }));
vi.mock("@jagentdesk/plugin/client", () => ({ openExternalUrl: () => undefined }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { UiRuntimeContext } = await import("../runtime");
const { Carousel } = await import("./layout");


function renderCompact(element: React.ReactElement): ReactTestRenderer {
  const value = { theme: { colors: new Proxy({}, { get: () => "#000" }) }, compact: true, platform: "ios" } as never;
  let renderer: ReactTestRenderer | undefined;
  act(() => {
    renderer = TestRenderer.create(<UiRuntimeContext.Provider value={value}>{element}</UiRuntimeContext.Provider>);
  });
  return renderer!;
}

describe("compact scrollers", () => {
  it("keeps the horizontal scroll indicator on Carousel", () => {
    const renderer = renderCompact(<Carousel props={{ children: [] }} />);
    const scroller = renderer.root.find((node) => (node.type as unknown) === "ScrollView");
    expect(scroller.props.showsHorizontalScrollIndicator).toBe(true);
  });
});
