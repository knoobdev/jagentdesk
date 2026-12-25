import { flushSync } from "react-dom";

interface PostTaskScheduler {
  postTask(
    callback: () => void,
    options: { priority: "user-blocking"; signal: AbortSignal },
  ): Promise<void>;
}

/**
 * Runs `render` in a task after the current one and renders its update in that task.
 *
 * A streaming agent queues a WebSocket message task every few milliseconds. A timer, and the
 * scheduler task React would render a plain update in, wait behind them; with the CPU throttled
 * 4x that delayed a chat's first page by about 400 ms. A user-blocking task runs ahead of them,
 * and `flushSync` renders in it instead of scheduling another task.
 */
export function renderInNextTask(render: () => void): () => void {
  const scheduler = (globalThis as { scheduler?: Partial<PostTaskScheduler> }).scheduler;
  if (typeof scheduler?.postTask !== "function") {
    const timer = setTimeout(() => flushSync(render), 0);
    return () => clearTimeout(timer);
  }
  const controller = new AbortController();
  scheduler
    .postTask(() => flushSync(render), { priority: "user-blocking", signal: controller.signal })
    .catch((error: unknown) => {
      if (controller.signal.aborted) return;
      throw error;
    });
  return () => controller.abort();
}
