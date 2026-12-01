// Loads the transcript footer before the host API reaches `@/components/message`, which imports it
// back (the same order fix as background-work/track-open.browser.test.tsx).
import { TurnFooter } from "@/agent-stream/turn-footer";
import { i18n as testI18n } from "@/i18n/i18next";
import React, { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { McpInstallCard } from "@jagentdesk/protocol/mcp-manager/rpc-schemas";
import { McpInstallCardBody } from "./install-card";

// App sources compile against the classic JSX runtime, which expects React on the global.
beforeEach(() => vi.stubGlobal("React", React));
expect(TurnFooter).toBeDefined();
void testI18n;

const mounted: { root: Root; container: HTMLDivElement }[] = [];
function mount(node: ReactNode) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(node));
  mounted.push({ root, container });
  return container;
}
afterEach(() => {
  for (const entry of mounted.splice(0)) {
    act(() => entry.root.unmount());
    entry.container.remove();
  }
});

const base: McpInstallCard = {
  id: "mobbin",
  name: "Mobbin",
  publisher: "Mobbin",
  sourceUrl: "https://github.com/mobbin/mcp",
  official: true,
  transport: "stdio",
  command: "npx -y @mobbin/mcp@1.2.3",
  url: null,
  version: "1.2.3",
  needs: ["MOBBIN_API_KEY"],
  host: "studio-mac",
  replaces: false,
};

const REMOTE_UNOFFICIAL: McpInstallCard = {
  ...base,
  official: false,
  transport: "remote",
  command: null,
  url: "https://mcp.vendor.test/mcp",
  needs: [],
};

describe("McpInstallCardBody (spec 46.3)", () => {
  it("shows publisher, source, type, the exact command, needs and host", () => {
    const container = mount(<McpInstallCardBody card={base} />);
    const text = container.textContent ?? "";
    for (const part of [
      "Publisher",
      "Mobbin",
      "Source",
      "https://github.com/mobbin/mcp",
      "Type",
      "Local command",
      "Runs",
      "npx -y @mobbin/mcp@1.2.3",
      "Needs",
      "MOBBIN_API_KEY",
      "Runs on studio-mac",
    ])
      expect(text).toContain(part);
    expect(container.querySelector('[data-testid="mcp-install-card-unofficial"]')).toBeNull();
  });

  it("shows the URL of a remote server and warns when the source is not official", () => {
    const container = mount(<McpInstallCardBody card={REMOTE_UNOFFICIAL} />);
    const text = container.textContent ?? "";
    expect(text).toContain("Remote server");
    expect(text).toContain("URL");
    expect(text).toContain("https://mcp.vendor.test/mcp");
    expect(text).not.toContain("Runs ");
    expect(text).not.toContain("Needs");
    expect(
      container.querySelector('[data-testid="mcp-install-card-unofficial"]')?.textContent,
    ).toBe("Not from an official source");
  });
});
