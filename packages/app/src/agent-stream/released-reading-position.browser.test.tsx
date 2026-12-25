import React, { act, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { RetainedPanelActivity } from "@/components/retained-panel";
import type { StreamItem } from "@/types/stream";
import type { StreamViewportHandle } from "./strategy";
import { useReleasedReadingPosition } from "./released-reading-position";

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const row = (id: string): StreamItem => ({
  kind: "assistant_message",
  id,
  text: id,
  timestamp: new Date("2026-12-25T10:00:00.000Z"),
});

interface ChatProps {
  agentId: string;
  items: StreamItem[];
  ready?: boolean;
  nearBottom?: boolean;
  readingRowId?: string | null;
  jumps: string[];
  reveals?: Set<string>;
}

function Chat({
  agentId,
  items,
  ready = true,
  nearBottom = false,
  readingRowId,
  jumps,
  reveals,
}: ChatProps) {
  const viewportRef = useRef<StreamViewportHandle | null>({
    scrollToBottom: () => undefined,
    prepareForViewportChange: () => undefined,
    scrollToMessage: (id: string) => jumps.push(id),
  });
  const onReadingPositionChange = useReleasedReadingPosition({
    serverId: "released-reading-position",
    agentId,
    isNearBottom: nearBottom,
    isHistoryReady: ready,
    items,
    viewportRef,
    revealLoadedMessage: (id) => reveals?.delete(id) ?? false,
  });
  if (readingRowId !== undefined) onReadingPositionChange(readingRowId);
  return null;
}

function show(active: boolean, chat: ChatProps | null) {
  act(() =>
    root.render(
      <RetainedPanelActivity active={active}>
        {chat ? <Chat {...chat} /> : null}
      </RetainedPanelActivity>,
    ),
  );
}

it("returns a hidden chat that was unmounted to the row the reader was on", () => {
  const jumps: string[] = [];
  const rows = [row("r1"), row("r2"), row("r3")];
  show(true, { agentId: "a", items: rows, readingRowId: "r2", jumps });
  show(false, { agentId: "a", items: rows, jumps });
  show(false, null);

  // Remounted from the replica cache: the row is not loaded yet.
  show(true, { agentId: "a", items: [row("r3")], jumps });
  expect(jumps).toEqual([]);
  // The tail page arrives but authoritative history is not applied yet.
  show(true, { agentId: "a", items: rows, ready: false, jumps });
  expect(jumps).toEqual([]);
  show(true, { agentId: "a", items: rows, jumps });
  expect(jumps).toEqual(["r2"]);
  // Once.
  show(true, { agentId: "a", items: [...rows, row("r4")], jumps });
  expect(jumps).toEqual(["r2"]);
});

it("reveals a row folded into history before jumping to it", () => {
  const jumps: string[] = [];
  const rows = [row("r1"), row("r2")];
  show(true, { agentId: "b", items: rows, readingRowId: "r1", jumps });
  show(false, { agentId: "b", items: rows, jumps });
  show(false, null);
  const reveals = new Set(["r1"]);
  // The reveal re-renders the view without new rows; the jump follows on its own.
  show(true, { agentId: "b", items: rows, jumps, reveals });
  expect(reveals.size).toBe(0);
  expect(jumps).toEqual(["r1"]);
});

it("does not remember a chat that followed its output or was closed while shown", () => {
  const jumps: string[] = [];
  const rows = [row("r1"), row("r2")];
  show(true, { agentId: "c", items: rows, readingRowId: "r2", nearBottom: true, jumps });
  show(false, { agentId: "c", items: rows, nearBottom: true, jumps });
  show(false, null);
  show(true, { agentId: "c", items: rows, jumps });
  expect(jumps).toEqual([]);

  show(true, { agentId: "d", items: rows, readingRowId: "r1", jumps });
  show(true, null);
  show(true, { agentId: "d", items: rows, jumps });
  expect(jumps).toEqual([]);
});
