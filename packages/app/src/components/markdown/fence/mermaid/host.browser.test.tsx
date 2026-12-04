import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { ToastProvider } from "@/contexts/toast-context";
import { MermaidFenceHost } from "./host.web";
import type { MarkdownPhase } from "./types";

vi.stubGlobal("React", React);
const container = document.createElement("div");
container.style.width = "640px";
document.body.appendChild(container);
const root = createRoot(container);
const textStyle = {};
const queryClient = new QueryClient();
const SOURCE = "graph TD\n  A --> B\n  B --> C";

afterEach(() => {
  act(() => root.render(null));
});

async function waitFor(check: () => boolean, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error("condition not met in time");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
  }
}

function renderHost(code: string, phase: MarkdownPhase) {
  root.render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <MermaidFenceHost
          code={code}
          phase={phase}
          inheritedStyles={textStyle}
          textStyle={textStyle}
        />
      </ToastProvider>
    </QueryClientProvider>,
  );
}

// Spec 47.1: a sandboxed iframe is a renderer process of its own (Chromium isolates sandboxed
// frames), so a finished diagram must not keep one alive.
it("shows a finished diagram as an image and lets its sandboxed frame go", async () => {
  await act(async () => renderHost(SOURCE, "complete"));
  await waitFor(() => container.querySelector("img") !== null);

  expect(container.querySelector("iframe")).toBeNull();
  const image = container.querySelector("img");
  expect(image?.getAttribute("src")).toMatch(/^data:image\/svg\+xml;charset=utf-8,%3Csvg/);
});

it("keeps the frame while a diagram streams and releases it when the message completes", async () => {
  const streamingSource = `${SOURCE}\n  C --> D`;
  await act(async () => renderHost(streamingSource, "streaming"));
  await waitFor(() => container.querySelector("iframe") !== null);
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 500));
  });
  expect(container.querySelector("iframe")).not.toBeNull();

  await act(async () => renderHost(streamingSource, "complete"));
  await waitFor(() => container.querySelector("img") !== null);
  expect(container.querySelector("iframe")).toBeNull();
});

it("shows a diagram rendered before from its image without starting a frame", async () => {
  await act(async () => renderHost(SOURCE, "complete"));
  await waitFor(() => container.querySelector("img") !== null);
  act(() => root.render(null));

  await act(async () => renderHost(SOURCE, "complete"));
  expect(container.querySelector("img")).not.toBeNull();
  expect(container.querySelector("iframe")).toBeNull();
});
