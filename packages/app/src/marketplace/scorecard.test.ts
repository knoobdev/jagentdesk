import { describe, expect, it } from "vitest";
import { normalizePlugin, type MarketplacePlugin } from "@/marketplace/catalog";
import {
  marketplaceHealth,
  marketplaceSecurityReview,
  marketplaceUpdates,
  relatedMarketplacePlugins,
} from "@/marketplace/scorecard";

const ALL_HEALTH = {
  manifestValid: true,
  hasReadme: true,
  hasLicense: true,
  hasTests: true,
  hasTypecheckScript: true,
  updatedRecently: true,
};

function plugin(fields: Record<string, unknown> = {}): MarketplacePlugin {
  const normalized = normalizePlugin({
    id: "account-switcher",
    url: "https://github.com/acme/account-switcher",
    repo: "acme/account-switcher",
    name: "Account switcher",
    categories: ["productivity"],
    manifest: { id: "account-switcher" },
    health: ALL_HEALTH,
    repoMeta: { stars: 2, defaultBranch: "main", pushedAt: "2026-10-22T12:33:47Z" },
    ...fields,
  });
  if (!normalized) throw new Error("fixture did not normalize");
  return normalized;
}

describe("marketplace health", () => {
  it("counts the six repository checks into a four-segment meter", () => {
    expect(marketplaceHealth(plugin())).toMatchObject({
      passed: 6,
      total: 6,
      score: 4,
      tone: "success",
    });
    expect(
      marketplaceHealth(plugin({ health: { ...ALL_HEALTH, hasTests: false, hasLicense: false } })),
    ).toMatchObject({ passed: 4, score: 3, tone: "warning" });
    expect(marketplaceHealth(plugin({ health: {} }))).toMatchObject({
      passed: 0,
      score: 1,
      tone: "danger",
    });
  });

  it("groups the checks into hygiene and maintenance signals", () => {
    const { signals } = marketplaceHealth(
      plugin({ health: { ...ALL_HEALTH, updatedRecently: false } }),
    );
    expect(signals.map((signal) => signal.id)).toEqual(["hygiene", "maintenance"]);
    expect(signals[1]?.checks).toEqual([{ id: "updatedRecently", ok: false }]);
  });
});

describe("marketplace security review", () => {
  const passed = { status: "passed", blockingFindings: 0, advisoryFindings: 0 };

  it("is absent without a scan, so no false review signal shows", () => {
    expect(marketplaceSecurityReview(plugin())).toBeNull();
    expect(marketplaceSecurityReview(plugin({ security: {} }))).toBeNull();
  });

  it("fills the meter for clean scans and lowers it for findings", () => {
    expect(
      marketplaceSecurityReview(plugin({ security: passed, npmSecurity: passed })),
    ).toMatchObject({ status: "passed", score: 4, tone: "success" });
    expect(
      marketplaceSecurityReview(plugin({ security: { ...passed, advisoryFindings: 2 } })),
    ).toMatchObject({ score: 3, tone: "warning", advisoryFindings: 2 });
    expect(
      marketplaceSecurityReview(plugin({ security: { ...passed, blockingFindings: 1 } })),
    ).toMatchObject({ score: 1, tone: "danger" });
  });

  it("keeps a status the app does not know", () => {
    expect(
      marketplaceSecurityReview(
        plugin({ security: passed, npmSecurity: { ...passed, status: "pending" } }),
      ),
    ).toMatchObject({ status: "pending", score: 2, tone: "warning" });
  });
});

describe("marketplace updates", () => {
  it("lists the npm release and the latest push, newest first", () => {
    const updates = marketplaceUpdates(
      plugin({
        package: "paseo-plugin-account-switcher",
        npm: { version: "0.3.4", publishedAt: "2026-10-23T08:00:00.000Z" },
      }),
    );
    expect(updates).toEqual([
      {
        kind: "release",
        label: "0.3.4",
        at: "2026-10-23T08:00:00.000Z",
        url: "https://www.npmjs.com/package/paseo-plugin-account-switcher/v/0.3.4",
      },
      {
        kind: "push",
        label: "",
        at: "2026-10-22T12:33:47Z",
        url: "https://github.com/acme/account-switcher",
      },
    ]);
  });

  it("is empty when the catalog has no dates", () => {
    expect(marketplaceUpdates(plugin({ repoMeta: {} }))).toEqual([]);
  });
});

describe("related plugins", () => {
  it("ranks by shared categories, then stars, and leaves the plugin itself out", () => {
    const current = plugin({ categories: ["git", "productivity"] });
    const both = plugin({ id: "both", name: "Both", categories: ["git", "productivity"] });
    const popularGit = plugin({
      id: "popular",
      name: "Popular",
      categories: ["git"],
      repoMeta: { stars: 90 },
    });
    const quietGit = plugin({ id: "quiet", name: "Quiet", categories: ["git"] });
    const unrelated = plugin({ id: "theme", name: "Theme", categories: ["theme"] });
    expect(
      relatedMarketplacePlugins(current, [current, quietGit, unrelated, popularGit, both]).map(
        (entry) => entry.id,
      ),
    ).toEqual(["both", "popular", "quiet"]);
  });

  it("caps the list and needs a category", () => {
    const current = plugin({ categories: ["git"] });
    const others = Array.from({ length: 6 }, (_, index) =>
      plugin({ id: `p${index}`, name: `P${index}`, categories: ["git"] }),
    );
    expect(relatedMarketplacePlugins(current, others)).toHaveLength(4);
    expect(relatedMarketplacePlugins(plugin({ categories: [] }), others)).toEqual([]);
  });
});
