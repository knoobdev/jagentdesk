// A File press must open the workspace panel without navigating the host window.
import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";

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
    Platform: { OS: "web", select: (choices: Record<string, unknown>) => choices.web ?? choices.default },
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

const { File } = await import("./content");
const { UiRuntimeContext } = await import("../runtime");

let renderer: TestRenderer.ReactTestRenderer | undefined;

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
});

function pressFile(openFile: ((path: string, line?: number) => void) | null): Event {
  const runtime = {
    openFile,
    theme: { colors: new Proxy({}, { get: () => "#000" }) },
  } as never;
  act(() => {
    renderer = TestRenderer.create(
      <UiRuntimeContext.Provider value={runtime}>
        <File props={{ path: "/workspace/docs/guide.md", line: 12 }} />
      </UiRuntimeContext.Provider>,
    );
  });
  const pressable = renderer!.root.find((node) => (node.type as unknown) === "Pressable");
  const event = new Event("click", { bubbles: true, cancelable: true });
  // react-native-web's Pressable stops bubbling, so the wrapper anchor's
  // onClick cannot cancel the browser's default navigation for this press.
  act(() => pressable.props.onPress(event));
  return event;
}

describe("File on web and desktop", () => {
  it("cancels host navigation on the press itself and opens the workspace file", () => {
    const openFile = vi.fn();
    const event = pressFile(openFile);

    expect(event.defaultPrevented).toBe(true);
    expect(openFile).toHaveBeenCalledExactlyOnceWith("/workspace/docs/guide.md", 12);
  });

  it("still cancels host navigation when no workspace opener is available", () => {
    expect(pressFile(null).defaultPrevented).toBe(true);
  });
});
