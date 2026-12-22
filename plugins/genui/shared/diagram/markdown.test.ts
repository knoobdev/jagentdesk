import { describe, expect, it } from "vitest";
import { parseInline } from "./markdown";

describe("parseInline links", () => {
  it("reads a Markdown link", () => {
    expect(parseInline("see [the docs](https://paseo.sh/docs) now")).toEqual([
      { kind: "text", text: "see " },
      { kind: "link", text: "the docs", url: "https://paseo.sh/docs" },
      { kind: "text", text: " now" },
    ]);
  });

  it("links a bare URL without its trailing punctuation", () => {
    expect(parseInline("go to https://paseo.sh/a_b_c.")).toEqual([
      { kind: "text", text: "go to " },
      { kind: "link", text: "https://paseo.sh/a_b_c", url: "https://paseo.sh/a_b_c" },
      { kind: "text", text: "." },
    ]);
  });

  it("leaves a URL inside code alone", () => {
    expect(parseInline("`https://paseo.sh`")).toEqual([{ kind: "code", text: "https://paseo.sh" }]);
  });

  it("reads a jagentdesk:// link", () => {
    expect(parseInline("[Open agent](jagentdesk://h/srv_1/agent/a1)")).toEqual([
      { kind: "link", text: "Open agent", url: "jagentdesk://h/srv_1/agent/a1" },
    ]);
  });

  it("shows a jagentdesk:// link outside the allowlist as its text", () => {
    expect(parseInline("[x](jagentdesk://pair#offer=abc)")).toEqual([{ kind: "text", text: "x" }]);
  });

  it("shows a link with an unsafe scheme as its text", () => {
    expect(parseInline("[x](javascript:void)")).toEqual([{ kind: "text", text: "x" }]);
  });
});

describe("parseInline underscores", () => {
  it("keeps underscores inside identifiers as text", () => {
    const spans = parseInline("One migration for: review_gate per project, task_checks, task_ideas, task_links.");
    expect(spans.every((span) => span.kind === "text")).toBe(true);
    expect(spans.map((span) => span.text).join("")).toBe("One migration for: review_gate per project, task_checks, task_ideas, task_links.");
  });

  it("keeps double-underscore identifiers like __init__.py as text", () => {
    for (const input of ["edit __init__.py now", "__init__.py", "see foo__bar__baz", "run __main__.run"]) {
      const spans = parseInline(input);
      expect(spans.every((span) => span.kind === "text")).toBe(true);
      expect(spans.map((span) => span.text).join("")).toBe(input);
    }
  });

  it("still reads _word_ and __word__ at word boundaries", () => {
    expect(parseInline("an _important_ step")[1]).toEqual({ kind: "italic", text: "important" });
    expect(parseInline("a __bold__ word")[1]).toEqual({ kind: "bold", text: "bold" });
  });
});

describe("parseInline balanced link parens and spaced asterisks", () => {
  it("preserves balanced parentheses in Markdown link URLs", () => {
    expect(parseInline("see [Foo](https://en.wikipedia.org/wiki/Foo_(bar)) now")).toEqual([
      { kind: "text", text: "see " },
      { kind: "link", text: "Foo", url: "https://en.wikipedia.org/wiki/Foo_(bar)" },
      { kind: "text", text: " now" },
    ]);
    expect(parseInline("(see [docs](https://paseo.sh/docs))")).toEqual([
      { kind: "text", text: "(see " },
      { kind: "link", text: "docs", url: "https://paseo.sh/docs" },
      { kind: "text", text: ")" },
    ]);
  });

  it("preserves asterisks bordered by whitespace while keeping valid emphasis", () => {
    expect(parseInline("5 * 3 * 2")).toEqual([{ kind: "text", text: "5 * 3 * 2" }]);
    expect(parseInline("* 3 *")).toEqual([{ kind: "text", text: "* 3 *" }]);
    expect(parseInline("** padded **")).toEqual([{ kind: "text", text: "** padded **" }]);
    expect(parseInline("*")).toEqual([{ kind: "text", text: "*" }]);
    expect(parseInline("*a* and *important* and **bold**")).toEqual([
      { kind: "italic", text: "a" },
      { kind: "text", text: " and " },
      { kind: "italic", text: "important" },
      { kind: "text", text: " and " },
      { kind: "bold", text: "bold" },
    ]);
  });

  it("handles long unclosed link destinations without catastrophic backtracking", () => {
    const input = `[a](${"a".repeat(20_000)}`;
    const start = Date.now();
    expect(parseInline(input)).toEqual([{ kind: "text", text: input }]);
    expect(Date.now() - start).toBeLessThan(500);
  });
});
