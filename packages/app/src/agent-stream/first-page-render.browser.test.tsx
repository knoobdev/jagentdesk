import React, { act } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { useFirstPageInItsOwnTask } from "./first-page-render";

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

const pendingChanges: boolean[] = [];
const recordPending = (pending: boolean) => {
  pendingChanges.push(pending);
};

let chatKey = "";
function Chat({ items, ready }: { items: string[]; ready: boolean }) {
  const shown = useFirstPageInItsOwnTask({
    chatKey,
    items,
    ready,
    onPendingChange: recordPending,
  });
  return (
    <div data-ready={String(shown.ready)} data-pending={String(shown.pending)}>
      {shown.items.join(",")}
    </div>
  );
}

const view = () => container.firstElementChild as HTMLElement;
const nextTasks = () => new Promise((resolve) => setTimeout(resolve, 50));

/** A store update outside act: React renders it synchronously, as a WebSocket message does. */
function deliver(items: string[], ready: boolean) {
  flushSync(() => root.render(<Chat items={items} ready={ready} />));
}

it("renders a chat's first page after the task that delivered it, behind the loading overlay", async () => {
  pendingChanges.length = 0;
  chatKey = "page-after-mount";
  deliver([], false);
  deliver(["a", "b"], true);

  expect(view().textContent).toBe("");
  expect(view().dataset.ready).toBe("false");
  expect(view().dataset.pending).toBe("true");
  expect(pendingChanges).toEqual([true]);

  await nextTasks();
  expect(view().textContent).toBe("a,b");
  expect(view().dataset.ready).toBe("true");
  expect(view().dataset.pending).toBe("false");
  expect(pendingChanges).toEqual([true, false]);
});

it("holds a chat that mounts with its first page, and not when it mounts again", async () => {
  pendingChanges.length = 0;
  chatKey = "page-on-mount";
  deliver(["a", "b"], true);
  expect(view().textContent).toBe("");
  expect(view().dataset.pending).toBe("true");
  await nextTasks();
  expect(view().textContent).toBe("a,b");
  expect(pendingChanges).toEqual([true, false]);

  act(() => root.unmount());
  root = createRoot(container);
  pendingChanges.length = 0;
  deliver(["a", "b"], true);
  expect(view().textContent).toBe("a,b");
  expect(view().dataset.pending).toBe("false");
  await nextTasks();
  expect(pendingChanges).toEqual([]);
});

it("renders an empty chat's first message at once", async () => {
  pendingChanges.length = 0;
  chatKey = "empty-chat";
  deliver([], true);
  deliver(["first message"], true);
  expect(view().textContent).toBe("first message");
  expect(view().dataset.pending).toBe("false");

  deliver(["first message", "reply"], true);
  expect(view().textContent).toBe("first message,reply");
  await nextTasks();
  expect(pendingChanges).toEqual([]);
});

it("drops the overlay when a chat unmounts before its first page renders", async () => {
  pendingChanges.length = 0;
  chatKey = "unmounted-while-held";
  deliver([], false);
  deliver(["a"], true);
  expect(pendingChanges).toEqual([true]);
  act(() => root.unmount());
  root = createRoot(container);
  expect(pendingChanges).toEqual([true, false]);
});

it("renders the first page in the next task while a stream keeps changing the rows", async () => {
  pendingChanges.length = 0;
  chatKey = "streaming";
  deliver([], false);
  deliver(["a"], true);
  // Stream flushes in the same task do not restart the held render or end it early.
  deliver(["a", "b"], true);
  deliver(["a", "b", "c"], true);
  expect(view().dataset.pending).toBe("true");
  expect(pendingChanges).toEqual([true]);

  await nextTasks();
  expect(view().textContent).toBe("a,b,c");
  expect(view().dataset.pending).toBe("false");
  expect(pendingChanges).toEqual([true, false]);

  deliver(["a", "b", "c", "d"], true);
  expect(view().textContent).toBe("a,b,c,d");
});
