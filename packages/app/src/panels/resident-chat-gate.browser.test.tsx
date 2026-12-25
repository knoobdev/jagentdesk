import React, { act, useEffect, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { RetainedPanelActivity } from "@/components/retained-panel";
import { useSessionStore } from "@/stores/session-store";
import type { StreamItem } from "@/types/stream";
import { ResidentChatGate } from "./resident-chat-gate";
import { RetainedChatContent } from "./retained-chat-content.web";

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

it("keeps a hidden chat mounted while its timeline is resident and unmounts it once released", () => {
  const serverId = "resident-chat-gate";
  const agentId = "long-chat";
  const store = useSessionStore.getState();
  store.initializeSession(serverId, null);
  const row: StreamItem = {
    id: "message",
    kind: "assistant_message",
    text: "a long transcript",
    timestamp: new Date(),
  };
  const mounts = { count: 0, live: 0 };
  function Chat() {
    const [draft] = useState(() => `mount ${++mounts.count}`);
    useEffect(() => {
      mounts.live += 1;
      return () => {
        mounts.live -= 1;
      };
    }, []);
    return <span>{draft}</span>;
  }
  const show = (active: boolean) =>
    act(() =>
      root.render(
        <RetainedPanelActivity active={active}>
          <ResidentChatGate serverId={serverId} agentId={agentId}>
            <RetainedChatContent>
              <Chat />
            </RetainedChatContent>
          </ResidentChatGate>
        </RetainedPanelActivity>,
      ),
    );
  try {
    store.setAgentStreamTail(serverId, new Map([[agentId, [row]]]));
    show(true);
    expect(container.textContent).toBe("mount 1");

    show(false);
    expect(mounts.live).toBe(1);

    act(() => store.releaseAgentTimeline(serverId, agentId));
    expect(mounts.live).toBe(0);
    expect(container.textContent).toBe("");

    show(true);
    expect(mounts.live).toBe(1);
    expect(container.textContent).toBe("mount 2");

    // A shown chat stays mounted while its timeline is cold, as when it first opens.
    act(() => store.releaseAgentTimeline(serverId, agentId));
    expect(container.textContent).toBe("mount 2");
  } finally {
    act(() => root.render(null));
    store.clearSession(serverId);
  }
});
