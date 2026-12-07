/** @vitest-environment jsdom */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { i18n } from "@/i18n/i18next";
import {
  enqueueOfflineMessage,
  type OfflineQueuedMessage,
  readOfflineOutbox,
  resetOfflineOutboxForTests,
  resolveOfflineDelivery,
  useOfflineOutboxFlush,
} from "./offline-outbox";
import { ComposerOfflineQueueTrack } from "./offline-track";

const SERVER = "host-1";
const AGENT = "agent-1";

/** The composer's part in it: the queued rows, and the flush that runs when the host is back. */
function Harness({
  connected,
  deliver,
  onError = () => {},
  onRestore = () => {},
}: {
  connected: boolean;
  deliver: (message: OfflineQueuedMessage) => Promise<void>;
  onError?: (error: unknown) => void;
  onRestore?: (message: OfflineQueuedMessage) => void;
}) {
  useOfflineOutboxFlush({ serverId: SERVER, agentId: AGENT, connected, deliver, onError });
  return <ComposerOfflineQueueTrack serverId={SERVER} agentId={AGENT} onRestore={onRestore} />;
}

function renderHarness(props: Parameters<typeof Harness>[0]) {
  const view = render(
    <I18nextProvider i18n={i18n}>
      <Harness {...props} />
    </I18nextProvider>,
  );
  return {
    ...view,
    setConnected(connected: boolean) {
      view.rerender(
        <I18nextProvider i18n={i18n}>
          <Harness {...props} connected={connected} />
        </I18nextProvider>,
      );
    },
  };
}

function queue(text: string, delivery: "queue" | "send" = "send"): OfflineQueuedMessage {
  let message: OfflineQueuedMessage | null = null;
  act(() => {
    message = enqueueOfflineMessage({
      serverId: SERVER,
      agentId: AGENT,
      text,
      attachments: [],
      delivery,
    });
  });
  if (!message) throw new Error("not queued");
  return message;
}

beforeEach(resetOfflineOutboxForTests);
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
    const deliver = vi.fn(async (message: OfflineQueuedMessage) => {
      delivered.push(message.text);
    });
    const view = renderHarness({ connected: false, deliver });
    queue("Run the migration");

    const row = screen.getByTestId("composer-offline-queue-row");
    expect(row.textContent).toContain("Queued · sends when reconnected");
    expect(row.textContent).toContain("Run the migration");
    expect(deliver).not.toHaveBeenCalled();

    view.setConnected(true);
    await waitFor(() => expect(screen.queryByTestId("composer-offline-queue-row")).toBeNull());
    expect(delivered).toEqual(["Run the migration"]);
    expect(readOfflineOutbox(SERVER, AGENT)).toEqual([]);
  });

  it("sends in the order they were written, each with the delivery it was queued with", async () => {
    const delivered: Array<[string, string]> = [];
    const view = renderHarness({
      connected: false,
      deliver: async (message) => {
        delivered.push([message.text, message.delivery]);
      },
    });
    queue("first", "queue");
    queue("second");
    queue("third");
    expect(screen.getAllByTestId("composer-offline-queue-row")).toHaveLength(3);

    view.setConnected(true);
    await waitFor(() => expect(readOfflineOutbox(SERVER, AGENT)).toHaveLength(0));
    expect(delivered).toEqual([
      ["first", "queue"],
      ["second", "send"],
      ["third", "send"],
    ]);
  });

  it("keeps a message that failed to send, and the ones behind it, for the next reconnect", async () => {
    let fail = true;
    const delivered: string[] = [];
    const onError = vi.fn();
    const deliver = async (message: OfflineQueuedMessage) => {
      if (fail) throw new Error("Transport not connected");
      delivered.push(message.text);
    };
    const view = renderHarness({ connected: false, deliver, onError });
    queue("one");
    queue("two");

    view.setConnected(true);
    await waitFor(() => expect(onError).toHaveBeenCalledTimes(1));
    expect(readOfflineOutbox(SERVER, AGENT).map((m) => [m.text, m.sending])).toEqual([
      ["one", false],
      ["two", false],
    ]);

    fail = false;
    view.setConnected(false);
    view.setConnected(true);
    await waitFor(() => expect(readOfflineOutbox(SERVER, AGENT)).toHaveLength(0));
    expect(delivered).toEqual(["one", "two"]);
  });

  it("puts a message back in the composer on edit, and drops it on cancel", () => {
    const onRestore = vi.fn();
    renderHarness({ connected: false, deliver: vi.fn(), onRestore });
    queue("edit me");
    queue("drop me");

    fireEvent.click(screen.getAllByLabelText("Edit queued message")[0]);
    expect(onRestore).toHaveBeenCalledWith(expect.objectContaining({ text: "edit me" }));
    fireEvent.click(screen.getAllByLabelText("Cancel queued message")[0]);
    expect(screen.queryByTestId("composer-offline-queue")).toBeNull();
    expect(readOfflineOutbox(SERVER, AGENT)).toEqual([]);
  });
});
