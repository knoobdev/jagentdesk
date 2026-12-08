/**
 * `promise`, or a rejection once `ms` pass without it settling. Host readings go through this
 * because a loaded machine (full swap, a saturated libuv pool) can leave `statfs`, a spawned
 * command or a helper answer pending for hours, and one pending part must not hold the sidebar
 * row's readings with it. The abandoned promise keeps running; its result is dropped.
 */
export function withDeadline<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} did not settle in ${ms} ms`)), ms);
    timer.unref?.();
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
        return undefined;
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}
