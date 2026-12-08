import type { JAgentDeskInternalLinkTarget } from "@jagentdesk/protocol/internal-link";
import { describe, expect, it, vi } from "vitest";
import { createLinkOpener, openExternalUrl } from "./open-external-url";

describe("unified link opening", () => {
  it.each([
    "javascript:alert(1)",
    "file:///etc/passwd",
    "ms-msdt:/id%20PCWDiagnostic",
    "intent://scan",
    "content://com.android.contacts/1",
    "jagentdesk://pair#offer=secret",
    "jagentdesk://app/chat",
    "jagentdesk://unknown",
    "/relative",
    "invalid",
  ])("safely ignores blocked or invalid URL %s for fire-and-forget callers", async (url) => {
    await expect(openExternalUrl(url)).resolves.toBeUndefined();
  });

  it("routes web, custom app, and internal jagentdesk:// links consistently on Desktop", async () => {
    const desktopOpened: string[] = [];
    const internalOpened: JAgentDeskInternalLinkTarget[] = [];
    const browserOpened: string[] = [];

    const open = createLinkOpener({
      isWeb: true,
      getDesktopOpenUrl: () => async (url) => {
        desktopOpened.push(url);
      },
      openBrowserWindow: (url) => browserOpened.push(url),
      openNativeUrl: vi.fn(),
      authorizeMobileExternalProtocol: vi.fn(async () => false),
      openInternalLink: (target) => internalOpened.push(target),
    });

    await open("https://example.com/docs");
    await open("vscode://vscode-remote/ssh-remote+box/repo");
    await open("jagentdesk://h/srv-1/agent/agent-2");
    await open("jagentdesk://pair#offer=secret");
    await open("javascript:alert(1)");

    expect(desktopOpened).toEqual([
      "https://example.com/docs",
      "vscode://vscode-remote/ssh-remote+box/repo",
    ]);
    expect(internalOpened).toEqual([{ kind: "agent", serverId: "srv-1", agentId: "agent-2" }]);
    expect(browserOpened).toEqual([]);
  });

  it("delegates web and custom app links to window.open on browser Web and navigates jagentdesk:// in-app", async () => {
    const browserOpened: string[] = [];
    const internalOpened: JAgentDeskInternalLinkTarget[] = [];

    const open = createLinkOpener({
      isWeb: true,
      getDesktopOpenUrl: () => undefined,
      openBrowserWindow: (url) => browserOpened.push(url),
      openNativeUrl: vi.fn(),
      authorizeMobileExternalProtocol: vi.fn(async () => false),
      openInternalLink: (target) => internalOpened.push(target),
    });

    await open("https://example.com/docs");
    await open("vscode://file/tmp/a.ts");
    await open("jagentdesk://settings/general");
    await open("jagentdesk://app/chat");
    await open("ms-msdt:/id");

    expect(browserOpened).toEqual(["https://example.com/docs", "vscode://file/tmp/a.ts"]);
    expect(internalOpened).toEqual([{ kind: "route", route: "/settings/general" }]);
  });

  it("runs mobile consent authorization for custom schemes, opens http(s) directly, and routes jagentdesk:// in-app on Mobile", async () => {
    const nativeOpened: string[] = [];
    const internalOpened: JAgentDeskInternalLinkTarget[] = [];
    const authorizationRequests: string[] = [];
    const allowedSchemes = new Set<string>(["obsidian:"]);

    const open = createLinkOpener({
      isWeb: false,
      getDesktopOpenUrl: () => undefined,
      openBrowserWindow: vi.fn(),
      openNativeUrl: async (url) => {
        nativeOpened.push(url);
      },
      authorizeMobileExternalProtocol: async (url) => {
        authorizationRequests.push(url);
        return allowedSchemes.has(new URL(url).protocol);
      },
      openInternalLink: (target) => internalOpened.push(target),
    });

    await open("https://example.com/docs");
    await open("jagentdesk://h/srv-1/workspace/ws-1");
    await open("jagentdesk://pair#offer=secret");
    await open("intent://scan");
    await open("mailto:person@example.com");
    await open("obsidian://open?vault=notes");

    expect(internalOpened).toEqual([{ kind: "workspace", serverId: "srv-1", workspaceId: "ws-1" }]);
    expect(authorizationRequests).toEqual([
      "mailto:person@example.com",
      "obsidian://open?vault=notes",
    ]);
    expect(nativeOpened).toEqual(["https://example.com/docs", "obsidian://open?vault=notes"]);
  });

  it("propagates native open failures to callers such as plugins and ExternalLink", async () => {
    const open = createLinkOpener({
      isWeb: false,
      getDesktopOpenUrl: () => undefined,
      openBrowserWindow: vi.fn(),
      openNativeUrl: async () => {
        throw new Error("No Activity found to handle Intent");
      },
      authorizeMobileExternalProtocol: async () => true,
      openInternalLink: vi.fn(),
    });

    await expect(open("obsidian://open?vault=notes")).rejects.toThrow(
      "No Activity found to handle Intent",
    );
  });
});
