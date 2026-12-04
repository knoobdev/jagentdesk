import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { LEFT_PANEL_RELEASE_MS, RetainedPanelActivity } from "@/components/retained-panel";
import { ArtifactHtmlPreview } from "./artifact-html-preview.web";

vi.stubGlobal("React", React);
const container = document.createElement("div");
document.body.appendChild(container);
const root = createRoot(container);

afterEach(() => {
  act(() => root.render(null));
  vi.useRealTimers();
});

function renderPreview(active: boolean) {
  root.render(
    <RetainedPanelActivity active={active}>
      <ArtifactHtmlPreview html="<p>artifact</p>" />
    </RetainedPanelActivity>,
  );
}

// Spec 47.1: a sandboxed frame is a renderer process of its own. A panel the user left for five
// minutes gives it back; showing the panel again loads the artifact again.
it("releases the sandboxed frame of a panel left for five minutes and restores it when shown", () => {
  vi.useFakeTimers();
  act(() => renderPreview(true));
  expect(container.querySelector("iframe")).not.toBeNull();

  act(() => renderPreview(false));
  act(() => vi.advanceTimersByTime(LEFT_PANEL_RELEASE_MS - 1));
  expect(container.querySelector("iframe")).not.toBeNull();
  act(() => vi.advanceTimersByTime(1));
  expect(container.querySelector("iframe")).toBeNull();

  act(() => renderPreview(true));
  expect(container.querySelector("iframe")).not.toBeNull();
});

it("keeps the frame of a panel that comes back within five minutes", () => {
  vi.useFakeTimers();
  act(() => renderPreview(false));
  act(() => vi.advanceTimersByTime(LEFT_PANEL_RELEASE_MS / 2));
  act(() => renderPreview(true));
  act(() => vi.advanceTimersByTime(LEFT_PANEL_RELEASE_MS));
  expect(container.querySelector("iframe")).not.toBeNull();
});
