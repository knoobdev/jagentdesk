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

const { compile, evaluate, initialState } = await import("../../shared/core");
const { registerRenderers, RenderNode } = await import("../node-renderer");
const { propsKey, usePersistedState, UiRuntimeContext } = await import("../runtime");
const { readStorage } = await import("../web");
const { List } = await import("./content");
const { Tabs } = await import("./layout");

registerRenderers({ List, Tabs } as never, () => null);

let blockCount = 0;
let blockKey = "";
const queued = new Map<string, string>();

function runtime() {
  return {
    setValue: () => undefined,
    run: async () => undefined,
    openFile: null,
    loadImage: null,
    readText: null,
    loadAudio: null,
    playAudio: null,
    answer: null,
    dismiss: () => undefined,
    queue: [],
    setQueued: (id: string, value: string | null) => {
      if (value === null) queued.delete(id);
      else queued.set(id, value);
    },
    queued: (id: string) => queued.get(id) ?? null,
    superseded: false,
    agentId: null,
    blockKey,
    theme: { colors: new Proxy({}, { get: () => "#000" }) },
    compact: false,
    platform: "ios" as const,
  } as never;
}

function render(element: React.ReactElement): ReactTestRenderer {
  let renderer: ReactTestRenderer | undefined;
  act(() => {
    renderer = TestRenderer.create(<UiRuntimeContext.Provider value={runtime()}>{element}</UiRuntimeContext.Provider>);
  });
  return renderer!;
}

function texts(renderer: ReactTestRenderer): string[] {
  return renderer.root.findAll((node) => (node.type as unknown) === "Text").flatMap((node) =>
    node.children.filter((child): child is string => typeof child === "string"),
  );
}

function pressable(renderer: ReactTestRenderer, label: string, index = 0): ReactTestInstance {
  const matches = renderer.root.findAll(
    (node) => (node.type as unknown) === "Pressable" && node.findAll((child) => child.children.includes(label)).length > 0,
  );
  const match = matches[index];
  if (!match) throw new Error(`no pressable "${label}"`);
  return match;
}

function press(renderer: ReactTestRenderer, label: string, index = 0): void {
  act(() => {
    (pressable(renderer, label, index).props.onPress as () => void)();
  });
}

function comment(renderer: ReactTestRenderer, index: number, value: string): void {
  press(renderer, "Comment", index);
  act(() => {
    (renderer.root.find((node) => (node.type as unknown) === "TextInput").props.onChangeText as (text: string) => void)(value);
  });
  press(renderer, "Save");
}

beforeEach(() => {
  blockCount += 1;
  blockKey = `block${blockCount}`;
  queued.clear();
});

describe("Tabs", () => {
  const firstItems = [{ title: "Link to comment" }, { title: "Filter" }];
  const secondItems = [{ title: "Guides" }, { title: "Frame as PNG" }];
  const spec = `Tabs(["Comments", "Player"], [
  List(${JSON.stringify(firstItems)}, comments: true),
  List(${JSON.stringify(secondItems)}, comments: true)
])`;

  function tabs(): React.ReactElement {
    const { program } = compile(spec);
    const { roots } = evaluate(program!, initialState(program!));
    return <RenderNode node={roots[0]!} />;
  }

  it("keeps a comment in one tab's List out of another tab's List", () => {
    const renderer = render(tabs());
    comment(renderer, 0, "Only in the first tab");
    expect(texts(renderer)).toContain("Only in the first tab");

    press(renderer, "Player");
    expect(texts(renderer)).toContain("Guides");
    expect(texts(renderer)).not.toContain("Only in the first tab");

    comment(renderer, 1, "Only in the second tab");
    const secondNotes = JSON.parse(readStorage(`${blockKey}:local:feedback:list:${propsKey(secondItems)}`) ?? "{}");
    expect(secondNotes).toEqual({ 1: { comment: "Only in the second tab" } });

    press(renderer, "Comments");
    expect(texts(renderer)).toContain("Only in the first tab");
    expect(texts(renderer)).not.toContain("Only in the second tab");
    const firstNotes = JSON.parse(readStorage(`${blockKey}:local:feedback:list:${propsKey(firstItems)}`) ?? "{}");
    expect(firstNotes).toEqual({ 0: { comment: "Only in the first tab" } });
  });
});

describe("usePersistedState", () => {
  let setStored: (next: string) => void = () => undefined;

  function Probe({ id }: { id: string }) {
    const [value, setValue] = usePersistedState<string>(id, "empty", (stored) => (typeof stored === "string" ? stored : null));
    setStored = setValue;
    return <>{value}</>;
  }

  it("reads the new key's value when its id changes and leaves that key alone", () => {
    const renderer = render(<Probe id="first" />);
    act(() => setStored("written under first"));
    expect(renderer.toJSON()).toBe("written under first");

    act(() => {
      renderer.update(
        <UiRuntimeContext.Provider value={runtime()}>
          <Probe id="second" />
        </UiRuntimeContext.Provider>,
      );
    });
    expect(renderer.toJSON()).toBe("empty");
    expect(readStorage(`${blockKey}:local:second`)).toBeNull();
  });
});
