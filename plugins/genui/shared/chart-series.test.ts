import { describe, expect, it } from "vitest";
import { compile, evaluate, specToMarkdown } from "./core";
import { checkSpec } from "./fallback";

const noLoad = async () => ({ ok: false as const, error: "no loads in this test" });

describe("Chart series shapes", () => {
  it("accepts {name: {values, tone}} as the catalog documents", async () => {
    const spec = `Chart("bar", ["a", "b"], {Billed: {values: [1, 2], tone: "warn"}, Other: [3, 4]}, stacked: true)`;
    const result = await checkSpec(spec, noLoad as never);
    expect(result.report).toMatch(/^No errors/);
    expect(result.ok).toBe(true);
  });
  it("normalizes named rows once for the checker, renderer and text fallback", async () => {
    const spec = `Chart("bar", ["a", "b"], [{name: "One", values: [11, null]}, {name: "Two", data: [22, 33], tone: "good"}])`;
    expect((await checkSpec(spec, noLoad as never)).ok).toBe(true);
    const { program } = compile(spec);
    expect(evaluate(program!, {}).roots[0]?.props.series).toEqual({
      One: [11, null],
      Two: { values: [22, 33], tone: "good" },
    });
    expect(specToMarkdown(spec)).toBe(specToMarkdown(`Chart("bar", ["a", "b"], {One: [11, null], Two: [22, 33]})`));
  });

  it.each([
    '[{name: "A", values: [1]}, {name: "A", data: [2]}]',
    '[{name: "A", values: [1], data: [2]}]',
    '[{name: "A", values: ["bad"]}]',
    '[{name: " ", values: [1]}]',
    '[{name: "__proto__", values: [1]}]',
    '[{name: "A", data: [1]}, 2]',
  ])("rejects ambiguous or invalid rows: %s", async (rows) => {
    expect((await checkSpec(`Chart("bar", ["a"], ${rows})`, noLoad as never)).ok).toBe(false);
  });

  it("still rejects a list of lists", async () => {
    const result = await checkSpec(`Chart("bar", ["a"], [[1]])`, noLoad as never);
    expect(result.ok).toBe(false);
    expect(result.report).toContain("uniquely named rows");
  });
});

describe("Chart text version", () => {
  it("reads values from {values, tone} entries", () => {
    const text = specToMarkdown(`Chart("bar", ["a", "b"], {Billed: {values: [11, 22], tone: "warn"}, Other: [3, 4]})`);
    expect(text).toContain("11");
    expect(text).toContain("22");
    expect(text).toContain("3");
  });
});
