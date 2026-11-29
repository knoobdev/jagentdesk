/** Sleeps up to `ms`; `wake()` ends the sleep early. */
export function wakeableSleep(ms: number): { promise: Promise<void>; wake: () => void } {
  let wake: () => void = () => {};
  let timer: ReturnType<typeof setTimeout> | undefined;
  const woken = new Promise<void>((resolve) => {
    wake = resolve;
  });
  const slept = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, ms);
  });
  return { promise: Promise.race([woken, slept]).finally(() => clearTimeout(timer)), wake };
}
