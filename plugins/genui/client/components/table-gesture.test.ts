import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { describe, expect, it, vi } from "vitest";
import type { PluginTheme } from "@jagentdesk/plugin";
import { Table } from "./data";
import { UiRuntimeContext, type UiRuntime } from "../runtime";

vi.mock("react-native", async () => {
  const ReactModule = await import("react");
  const host = (name: string) => (props: Record<string, unknown>) =>
    ReactModule.createElement(name, props, props.children as React.ReactNode);
  return {
    View: host("View"),
    Text: host("Text"),
    Pressable: host("Pressable"),
    ScrollView: host("NativeScrollView"),
    StyleSheet: {
      hairlineWidth: 1,
      create: <T,>(styles: T): T => styles,
      absoluteFill: {},
    },
    Platform: {
      OS: "android",
      select: (options: Record<string, unknown>) => options.android ?? options.default,
    },
  };
});

vi.mock("@jagentdesk/plugin/client", () => ({ openExternalUrl: vi.fn() }));

vi.mock("@jagentdesk/plugin/client/react-native", async () => {
  const ReactModule = await import("react");
  const host = (name: string) => (props: Record<string, unknown>) =>
    ReactModule.createElement(name, props, props.children as React.ReactNode);
  return {
    Icon: host("Icon"),
    Modal: Object.assign(host("Modal"), { Content: host("ModalContent") }),
    TextInput: host("PaseoTextInput"),
    copyText: vi.fn(),
    useToast: () => ({ show: vi.fn(), error: vi.fn() }),
    useRevealedText: (text: string) => text,
  };
});

vi.mock("@jagentdesk/plugin/client/ui", async () => {
  const ReactModule = await import("react");
  const host = (name: string) => (props: Record<string, unknown>) =>
    ReactModule.createElement(name, props, props.children as React.ReactNode);
  return {
    ExternalLink: host("ExternalLink"),
    Markdown: host("Markdown"),
    ScrollView: host("HostScrollView"),
  };
});

const theme = {
  colors: {
    accent: "#0066ff",
    border: "#dddddd",
    foreground: "#111111",
    foregroundMuted: "#666666",
    statusDanger: "#cc0000",
    statusSuccess: "#008800",
    statusWarning: "#aa8800",
    surface0: "#ffffff",
    surface1: "#ffffff",
    surface2: "#eeeeee",
  },
} as unknown as PluginTheme;

const runtime: UiRuntime = {
  setValue: () => {},
  run: async () => {},
  openFile: null,
  loadImage: null,
  readText: null,
  loadAudio: null,
  playAudio: null,
  answer: null,
  dismiss: () => {},
  queue: [],
  setQueued: () => {},
  queued: () => null,
  superseded: false,
  agentId: null,
  blockKey: null,
  theme,
  compact: true,
  platform: "android",
};

interface RenderedNode {
  type: string;
  props: Record<string, unknown>;
  children: Array<RenderedNode | string> | null;
}

type RenderedTree = RenderedNode | Array<RenderedNode | string> | string | null | undefined;

function nodesOfType(node: RenderedTree, type: string): RenderedNode[] {
  if (node === null || node === undefined || typeof node === "string") return [];
  if (Array.isArray(node)) return node.flatMap((child) => nodesOfType(child, type));
  return [
    ...(node.type === type ? [node] : []),
    ...nodesOfType(node.children, type),
  ];
}

function textContent(node: TestRenderer.ReactTestInstance | string): string {
  if (typeof node === "string") return node;
  return node.children.map(textContent).join("");
}

function findButton(root: TestRenderer.ReactTestInstance, label: string): TestRenderer.ReactTestInstance {
  const match = root.findAll((node) => node.type === "Pressable" && textContent(node).trim() === label)[0];
  if (!match) throw new Error(`button not found: ${label}`);
  return match;
}

describe("Table horizontal scrolling", () => {
  it("uses Paseo's panel-aware scroller with nested scrolling so Android keeps the swipe on the table", () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      renderer = TestRenderer.create(
        React.createElement(
          UiRuntimeContext.Provider,
          { value: runtime },
          React.createElement(Table, {
            props: {
              columns: ["Name", "Role", "Status", "Notes"],
              rows: [["Ada", "Engineer", "Active", "Long note"]],
            },
          }),
        ),
      );
    });

    const tree = renderer.toJSON() as RenderedTree;
    expect(nodesOfType(tree, "NativeScrollView")).toHaveLength(0);
    const scrollers = nodesOfType(tree, "HostScrollView");
    expect(scrollers).toHaveLength(1);
    expect(scrollers[0]!.props.horizontal).toBe(true);
    expect(scrollers[0]!.props.nestedScrollEnabled).toBe(true);

    // A phone-width table with four columns overflows; Android keeps a visible scrollbar once overflow is known.
    act(() => {
      (scrollers[0]!.props.onLayout as (event: unknown) => void)({
        nativeEvent: { layout: { width: 320, height: 100 } },
      });
    });
    const overflowing = nodesOfType(renderer.toJSON() as RenderedTree, "HostScrollView")[0]!;
    expect(overflowing.props.showsHorizontalScrollIndicator).toBe(true);
    expect(overflowing.props.persistentScrollbar).toBe(true);
  });

  it("keeps an unsaved comment draft when remeasuring crosses the overflow threshold", () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      renderer = TestRenderer.create(
        React.createElement(
          UiRuntimeContext.Provider,
          { value: runtime },
          React.createElement(Table, {
            props: {
              columns: ["Name", "Role", "Status", "Notes"],
              rows: [["Ada", "Engineer", "Active", "Long note"]],
              comments: true,
            },
          }),
        ),
      );
    });

    // 手机竖屏下四列表格（4 × 96px）放不下；先量出宽度，让 Android 滚条生效。
    act(() => {
      (renderer.root.findByType("HostScrollView").props.onLayout as (event: unknown) => void)({
        nativeEvent: { layout: { width: 320, height: 100 } },
      });
    });
    expect(renderer.root.findByType("HostScrollView").props.persistentScrollbar).toBe(true);

    // 打开第一行的评论框，写一半但不保存。
    act(() => {
      (findButton(renderer.root, "Comment").props.onPress as () => void)();
    });
    act(() => {
      (renderer.root.findByType("PaseoTextInput").props.onChangeText as (text: string) => void)("half-written");
    });
    expect(renderer.root.findByType("PaseoTextInput").props.value).toBe("half-written");

    // 旋到更宽后不再溢出，ScrollView 按 key 重建；草稿必须跟着保留，不能退回成“Comment”按钮。
    act(() => {
      (renderer.root.findByType("HostScrollView").props.onLayout as (event: unknown) => void)({
        nativeEvent: { layout: { width: 400, height: 100 } },
      });
    });
    expect(renderer.root.findByType("HostScrollView").props.persistentScrollbar).toBe(false);
    expect(renderer.root.findByType("PaseoTextInput").props.value).toBe("half-written");
  });

  it("does not carry a row's draft over to a different table state", () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    let renderer!: TestRenderer.ReactTestRenderer;
    const tableFor = (rows: string[][]) =>
      React.createElement(
        UiRuntimeContext.Provider,
        { value: runtime },
        React.createElement(Table, {
          props: { columns: ["Name", "Role", "Status", "Notes"], rows, comments: true },
        }),
      );
    act(() => {
      renderer = TestRenderer.create(tableFor([["Ada", "Engineer", "Active", "Long note"]]));
    });
    act(() => {
      (renderer.root.findByType("HostScrollView").props.onLayout as (event: unknown) => void)({
        nativeEvent: { layout: { width: 320, height: 100 } },
      });
    });

    // 在 Ada 这一行写一条未保存的评论。
    act(() => {
      (findButton(renderer.root, "Comment").props.onPress as () => void)();
    });
    act(() => {
      (renderer.root.findByType("PaseoTextInput").props.onChangeText as (text: string) => void)("for Ada only");
    });
    expect(renderer.root.findByType("PaseoTextInput").props.value).toBe("for Ada only");

    // rows 换成另一组（scope 变了）：Bob 这一行不能继承 Ada 的草稿，应回到未编辑状态。
    act(() => {
      renderer.update(tableFor([["Bob", "Designer", "Away", "Short note"]]));
    });
    expect(renderer.root.findAllByType("PaseoTextInput")).toHaveLength(0);
    expect(findButton(renderer.root, "Comment")).toBeTruthy();
  });
});
