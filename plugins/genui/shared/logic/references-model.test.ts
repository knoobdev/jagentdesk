import { describe, expect, it } from "vitest";
import { sourceLinks } from "./references-model";

describe("sourceLinks", () => {
  it("accepts http and https URLs", () => {
    const links = sourceLinks([
      "http://git.example.com/group/project/-/merge_requests/2",
      "https://example.com/docs",
    ]);

    expect(links).toHaveLength(2);
    expect(links[0]).toMatchObject({
      ok: true,
      href: "http://git.example.com/group/project/-/merge_requests/2",
      domain: "git.example.com",
    });
    expect(links[1]).toMatchObject({ ok: true, href: "https://example.com/docs", domain: "example.com" });
  });

  it("accepts {url, title, note} objects with an http url", () => {
    const links = sourceLinks([
      {
        url: "http://git.example.com/group/project/-/merge_requests/2",
        title: "Merge request !2",
        note: "Access request custom roles",
      },
    ]);

    expect(links[0]).toMatchObject({
      ok: true,
      title: "Merge request !2",
      note: "Access request custom roles",
    });
  });

  it("refuses schemes other than http(s)", () => {
    const links = sourceLinks(["javascript:alert(1)", "ftp://example.com/file"]);

    expect(links[0]).toMatchObject({
      ok: false,
      error: "Not an http(s) or jagentdesk link: javascript:alert(1)",
    });
    expect(links[1]).toMatchObject({
      ok: false,
      error: "Not an http(s) or jagentdesk link: ftp://example.com/file",
    });
  });

  it("skips the last item while it is still streaming without a url", () => {
    expect(sourceLinks([{ title: "Still writing" }])).toEqual([]);
  });
});
