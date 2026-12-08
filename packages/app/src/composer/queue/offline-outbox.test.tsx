/** @vitest-environment jsdom */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { I18nextProvider } from "react-i18next";
import { createJSONStorage } from "zustand/middleware";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DaemonClient } from "@jagentdesk/client/internal/daemon-client";
import { i18n } from "@/i18n/i18next";
import { useSessionStore } from "@/stores/session-store";
import { createDraftPersistStorage } from "@/stores/draft-store/persistence";
import { OfflineOutboxFlusher } from "./offline-flusher";
import {
  createOfflineOutbox,
  OFFLINE_OUTBOX_MAX_BYTES,
  OFFLINE_OUTBOX_MAX_PER_AGENT,
  OFFLINE_OUTBOX_STORAGE_KEY,
  type OfflineOutbox,
  OfflineOutboxFullError,
  type OfflineQueuedMessage,
  offlineOutbox,
  resolveOfflineDelivery,
} from "./offline-outbox";
import { ComposerOfflineQueueTrack } from "./offline-track";

const SERVER = "host-1";
const AGENT = "agent-1";

const runtime = vi.hoisted(() => ({ connected: false, listeners: new Set<() => void>() }));
vi.mock("@/runtime/host-runtime", async (importOriginal) => {
  const { useSyncExternalStore } = await import("react");
  const subscribe = (listener: () => void) => {
    runtime.listeners.add(listener);
    return () => runtime.listeners.delete(listener);
  };
  return {
    ...(await importOriginal<typeof import("@/runtime/host-runtime")>()),
    useHostRuntimeIsConnected: () => useSyncExternalStore(subscribe, () => runtime.connected),
  };
});

function setConnected(connected: boolean): void {
  act(() => {
    runtime.connected = connected;
    for (const listener of runtime.listeners) listener();
  });
}

/** A store over the same AsyncStorage backing, as the app builds one at launch. */
function launchOutbox(): OfflineOutbox {
  return createOfflineOutbox(createDraftPersistStorage(createJSONStorage(() => AsyncStorage)));
}

const CLIENT = {} as DaemonClient;

type Deliver = (input: { message: OfflineQueuedMessage }) => Promise<void>;

/** The parts of the app the outbox runs through: the queued rows and the per-host flusher. */
function renderApp(outbox: OfflineOutbox, deliver: Deliver, onRestore = vi.fn()) {
  return render(
    <I18nextProvider i18n={i18n}>
      <OfflineOutboxFlusher serverId={SERVER} client={CLIENT} outbox={outbox} deliver={deliver} />
      {outbox === offlineOutbox ? (
        <ComposerOfflineQueueTrack serverId={SERVER} agentId={AGENT} onRestore={onRestore} />
      ) : null}
    </I18nextProvider>,
  );
}

function queue(
  outbox: OfflineOutbox,
  text: string,
  options: Partial<Pick<OfflineQueuedMessage, "delivery" | "attachments">> & {
    agentId?: string;
  } = {},
): OfflineQueuedMessage {
  let message: OfflineQueuedMessage | null = null;
  act(() => {
    message = outbox.enqueue({
      serverId: SERVER,
      agentId: options.agentId ?? AGENT,
      text,
      attachments: options.attachments ?? [],
      hiddenAttachments: [],
      delivery: options.delivery ?? "send",
      activeTurnBehavior: "interrupt",
    });
  });
  if (!message) throw new Error("not queued");
  return message;
}

beforeEach(async () => {
  await AsyncStorage.removeItem(OFFLINE_OUTBOX_STORAGE_KEY);
  offlineOutbox.reset();
  runtime.connected = false;
  useSessionStore.setState((state) => ({
    sessions: {
      ...state.sessions,
      [SERVER]: { serverInfo: { serverId: SERVER } } as never,
    },
  }));
});
afterEach(cleanup);

describe("resolveOfflineDelivery", () => {
  it("waits behind a running turn only where the host keeps a queue", () => {
    const base = { isAgentRunning: true, hostHasMessageQueue: true, forceSend: undefined };
    expect(resolveOfflineDelivery(base)).toBe("queue");
    expect(resolveOfflineDelivery({ ...base, forceSend: true })).toBe("send");
    expect(resolveOfflineDelivery({ ...base, hostHasMessageQueue: false })).toBe("send");
    expect(resolveOfflineDelivery({ ...base, isAgentRunning: false })).toBe("send");
  });
});

describe("offline outbox", () => {
  it("shows a message sent while disconnected as queued, and sends it on reconnect", async () => {
    const delivered: string[] = [];
    renderApp(offlineOutbox, async ({ message }) => {
      delivered.push(message.text);
    });
    queue(offlineOutbox, "Run the migration");

    const row = screen.getByTestId("composer-offline-queue-row");
    expect(row.textContent).toContain("Queued · sends when reconnected");
    expect(row.textContent).toContain("Run the migration");
    expect(delivered).toEqual([]);

    setConnected(true);
    await waitFor(() => expect(screen.queryByTestId("composer-offline-queue-row")).toBeNull());
    expect(delivered).toEqual(["Run the migration"]);
  });

  it("sends in the order they were written, each with the delivery it was queued with", async () => {
    const delivered: Array<[string, string]> = [];
    renderApp(offlineOutbox, async ({ message }) => {
      delivered.push([message.text, message.delivery]);
    });
    queue(offlineOutbox, "first", { delivery: "queue" });
    queue(offlineOutbox, "second");
    queue(offlineOutbox, "third");
    expect(screen.getAllByTestId("composer-offline-queue-row")).toHaveLength(3);

    setConnected(true);
    await waitFor(() => expect(offlineOutbox.read(SERVER, AGENT)).toHaveLength(0));
    expect(delivered).toEqual([
      ["first", "queue"],
      ["second", "send"],
      ["third", "send"],
    ]);
  });

  it("keeps a message that failed to send, says why, and sends it on the next reconnect", async () => {
    let fail = true;
    const delivered: string[] = [];
    renderApp(offlineOutbox, async ({ message }) => {
      if (fail) throw new Error("Agent is busy");
      delivered.push(message.text);
    });
    queue(offlineOutbox, "one");
    queue(offlineOutbox, "two");

    setConnected(true);
    await waitFor(() =>
      expect(screen.getByTestId("composer-offline-queue-error").textContent).toBe(
        "Couldn't send: Agent is busy",
      ),
    );
    expect(offlineOutbox.read(SERVER, AGENT).map((m) => [m.text, m.sending])).toEqual([
      ["one", false],
      ["two", false],
    ]);

    fail = false;
    setConnected(false);
    setConnected(true);
    await waitFor(() => expect(offlineOutbox.read(SERVER, AGENT)).toHaveLength(0));
    expect(delivered).toEqual(["one", "two"]);
  });

  it("puts a message back in the composer on edit, and drops it on cancel", () => {
    const onRestore = vi.fn();
    renderApp(offlineOutbox, vi.fn(), onRestore);
    queue(offlineOutbox, "edit me");
    queue(offlineOutbox, "drop me");

    fireEvent.click(screen.getAllByLabelText("Edit queued message")[0]);
    expect(onRestore).toHaveBeenCalledWith(expect.objectContaining({ text: "edit me" }));
    fireEvent.click(screen.getAllByLabelText("Cancel queued message")[0]);
    expect(screen.queryByTestId("composer-offline-queue")).toBeNull();
    expect(offlineOutbox.read(SERVER, AGENT)).toEqual([]);
  });
});

describe("offline outbox across an app restart", () => {
  it("keeps queued messages on disk and sends them once the host is back after a restart", async () => {
    const before = launchOutbox();
    await before.whenHydrated();
    queue(before, "written before the restart", { delivery: "queue" });
    queue(before, "and another one", { agentId: "agent-2" });
    await act(async () => {
      await Promise.resolve();
    });
    expect(await AsyncStorage.getItem(OFFLINE_OUTBOX_STORAGE_KEY)).toContain(
      "written before the restart",
    );

    // The app starts again: a new store loads what the old one wrote. Nothing is "sending".
    const after = launchOutbox();
    await after.whenHydrated();
    expect(after.read(SERVER, AGENT).map((m) => [m.text, m.delivery, m.sending])).toEqual([
      ["written before the restart", "queue", false],
    ]);
    expect(after.read(SERVER, "agent-2").map((m) => m.text)).toEqual(["and another one"]);

    // No chat is open; the host's flusher sends every agent's messages once it is connected.
    const delivered: string[] = [];
    renderApp(after, async ({ message }) => {
      delivered.push(message.text);
    });
    expect(delivered).toEqual([]);
    setConnected(true);
    await waitFor(() =>
      expect(delivered.sort()).toEqual(["and another one", "written before the restart"]),
    );
    await waitFor(() => expect(after.read(SERVER, AGENT)).toHaveLength(0));

    // What was sent is gone from disk too.
    const third = launchOutbox();
    await third.whenHydrated();
    await waitFor(async () =>
      expect(await AsyncStorage.getItem(OFFLINE_OUTBOX_STORAGE_KEY)).not.toContain(
        "written before the restart",
      ),
    );
  });

  it("refuses, rather than drops, a send past its bounds", () => {
    const outbox = launchOutbox();
    for (let i = 0; i < OFFLINE_OUTBOX_MAX_PER_AGENT; i += 1) queue(outbox, `message ${i}`);
    expect(() => queue(outbox, "one too many")).toThrow(OfflineOutboxFullError);
    expect(outbox.read(SERVER, AGENT)).toHaveLength(OFFLINE_OUTBOX_MAX_PER_AGENT);

    const huge = "x".repeat(OFFLINE_OUTBOX_MAX_BYTES);
    expect(() => queue(outbox, huge, { agentId: "agent-3" })).toThrow(OfflineOutboxFullError);
    expect(outbox.read(SERVER, "agent-3")).toHaveLength(0);
  });

  it("names the attachment files its messages point at, so draft GC keeps them", () => {
    const outbox = launchOutbox();
    queue(outbox, "with a picture", {
      attachments: [
        {
          kind: "image",
          metadata: { id: "att-1", mimeType: "image/png", storageType: "web-indexeddb" },
        } as never,
      ],
    });
    expect(outbox.collectAttachmentIds()).toEqual(["att-1"]);
  });
});
