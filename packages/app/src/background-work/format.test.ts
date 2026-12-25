import { afterEach, describe, expect, it, vi } from "vitest";
import { i18n } from "@/i18n/i18next";
import { formatBackgroundElapsed, formatReadTime, truncatePathMiddle } from "./format";

describe("formatReadTime", () => {
  const now = Date.parse("2026-12-25T10:00:00.000Z");
  const at = (msAgo: number) => new Date(now - msAgo).toISOString();

  afterEach(() => vi.unstubAllGlobals());

  // The iPhone and Android apps crashed here: Hermes has no Intl.RelativeTimeFormat.
  it("words the time on an engine without Intl.RelativeTimeFormat", () => {
    vi.stubGlobal("Intl", {
      ...Intl,
      NumberFormat: Intl.NumberFormat,
      RelativeTimeFormat: undefined,
    });

    expect(formatReadTime(at(20_000), i18n.t, now)).toBe("just now");
    expect(formatReadTime(at(5 * 60_000), i18n.t, now)).toBe("5m ago");
    expect(formatReadTime(at(3 * 3_600_000), i18n.t, now)).toBe("3h ago");
  });

  it("gives the date after a day, and nothing for a time it cannot read", () => {
    expect(formatReadTime(at(30 * 3_600_000), i18n.t, now)).toMatch(/\d/);
    expect(formatReadTime(at(30 * 3_600_000), i18n.t, now)).not.toContain("ago");
    expect(formatReadTime("not a time", i18n.t, now)).toBe("");
  });
});

describe("formatBackgroundElapsed", () => {
  it("keeps the sidebar line to one or two units", () => {
    expect(formatBackgroundElapsed(-5)).toBe("0s");
    expect(formatBackgroundElapsed(45_400)).toBe("45s");
    expect(formatBackgroundElapsed(125_000)).toBe("2m");
    expect(formatBackgroundElapsed(3_600_000)).toBe("1h");
    expect(formatBackgroundElapsed(3_900_000)).toBe("1h 5m");
  });
});

describe("truncatePathMiddle", () => {
  it("leaves a folder that fits alone", () => {
    expect(truncatePathMiddle("~/code/app", 40)).toBe("~/code/app");
  });

  it("keeps the root and as many trailing folders as fit", () => {
    expect(truncatePathMiddle("~/.jad-plat/projects/client/bgdetail-workspace", 34)).toBe(
      "~/…/client/bgdetail-workspace",
    );
    expect(truncatePathMiddle("/srv/build/agents/one/two/three", 22)).toBe("/srv/…/one/two/three");
  });

  it("keeps the last folder whole when nothing else fits", () => {
    expect(truncatePathMiddle("~/a/b/a-very-long-folder-name", 10)).toBe(
      "~/…/a-very-long-folder-name",
    );
  });
});
