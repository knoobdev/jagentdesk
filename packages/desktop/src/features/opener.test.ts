import { describe, expect, it } from "vitest";

import { createExternalUrlOpener } from "./opener";

describe("desktop opener", () => {
  it("passes a canonical web URL to its external owner", async () => {
    const opened: string[] = [];
    const { open } = createExternalUrlOpener({
      open: async (url) => {
        opened.push(url);
      },
    });

    await open("https://example.com/docs#install");

    expect(opened).toEqual(["https://example.com/docs#install"]);
  });

  it("does not hand non-web or relative URLs to the external owner", async () => {
    const opened: string[] = [];
    const { open } = createExternalUrlOpener({
      open: async (url) => {
        opened.push(url);
      },
    });

    for (const input of [
      "file:///private/data",
      "javascript:alert(1)",
      "jagentdesk://settings",
      "/docs",
      null,
    ]) {
      await expect(open(input)).rejects.toThrow("Only HTTP(S) URLs can open externally.");
    }

    expect(opened).toEqual([]);
  });

  it("sends a plain web popup to the system browser", async () => {
    const opened: string[] = [];
    const { handleWindowOpen } = createExternalUrlOpener({
      open: async (externalUrl) => {
        opened.push(externalUrl);
      },
    });

    const result = handleWindowOpen({ url: "https://example.com/plugin-docs" }, (error) => {
      throw error;
    });

    expect(result).toEqual({ action: "deny" });
    await Promise.resolve();
    expect(opened).toEqual(["https://example.com/plugin-docs"]);
  });

  it.each([
    {
      scenario: "a web form submission with a POST body",
      url: "https://example.com/submit",
      postBody: {
        contentType: "application/x-www-form-urlencoded",
        data: [{ type: "rawData" as const, bytes: Buffer.from("name=JAgentDesk") }],
      },
    },
    { scenario: "a non-web popup", url: "about:blank" },
  ])("keeps $scenario in Electron", ({ url, postBody }) => {
    const opened: string[] = [];
    const { handleWindowOpen } = createExternalUrlOpener({
      open: async (externalUrl) => {
        opened.push(externalUrl);
      },
    });

    const result = handleWindowOpen({ url, postBody }, (error) => {
      throw error;
    });

    expect(result).toEqual({ action: "allow" });
    expect(opened).toEqual([]);
  });
});
