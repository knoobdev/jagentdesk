/** Runs `render` in a task after the current one. */
export function renderInNextTask(render: () => void): () => void {
  const timer = setTimeout(render, 0);
  return () => clearTimeout(timer);
}
