// Snippet states: a failed evaluation shows its error, a pending file shows a placeholder.
import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { describe, expect, it, vi } from "vitest";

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
  TextInput: () => null,
  copyText: () => undefined,
  useToast: () => ({ show: () => undefined }),
}));
vi.mock("@jagentdesk/plugin/client/ui", () => ({ ExternalLink: () => null }));
vi.mock("@jagentdesk/plugin/client", () => ({ openExternalUrl: () => undefined }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { Snippet } = await import("./data");
const { UiRuntimeContext } = await import("../runtime");

function texts(props: Record<string, unknown>): string[] {
  const runtime = { openFile: null, theme: { colors: new Proxy({}, { get: () => "#000" }) } } as never;
  let renderer: TestRenderer.ReactTestRenderer | undefined;
  act(() => {
    renderer = TestRenderer.create(
      <UiRuntimeContext.Provider value={runtime}>
        <Snippet props={props as never} />
      </UiRuntimeContext.Provider>,
    );
  });
  return renderer!.root
    .findAll((node) => (node.type as unknown) === "Text")
    .flatMap((node) => node.children.filter((child): child is string => typeof child === "string"));
}

describe("Snippet", () => {
  it("shows the error when evaluation fails", () => {
    expect(texts({ path: "a.ts", from: 1, code: null, error: "file not found" })).toContain("file not found");
  });
  it("shows Loading… while the file is pending", () => {
    expect(texts({ path: "a.ts", from: 1, code: null, error: null })).toContain("Loading…");
  });
  it("shows the code when loaded", () => {
    const out = texts({ path: "a.ts", from: 1, code: "x\ny", error: null });
    expect(out).toContain("x");
    expect(out).not.toContain("Loading…");
  });
});
