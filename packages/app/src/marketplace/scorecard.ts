import type { MarketplacePlugin, MarketplaceSecurityScan } from "@/marketplace/catalog";

// Paseo #11563 scorecard, built from what JAgentDesk's community catalog actually sends: the six
// repository health checks, the automated security scan, release and push dates, and categories.
// The catalog has no registry review, health grade or revision history, so nothing here invents
// one: the meters count real checks and real scan findings.

export type ScorecardTone = "success" | "warning" | "danger";

export interface ScorecardMeter {
  /** 1 to 4 filled segments. */
  score: number;
  tone: ScorecardTone;
}

export type HealthCheckId =
  | "manifestValid"
  | "hasReadme"
  | "hasLicense"
  | "hasTests"
  | "hasTypecheck"
  | "updatedRecently";

export interface HealthCheck {
  id: HealthCheckId;
  ok: boolean;
}

export interface HealthSignal {
  id: "hygiene" | "maintenance";
  checks: HealthCheck[];
}

export interface MarketplaceHealthSummary extends ScorecardMeter {
  passed: number;
  total: number;
  signals: HealthSignal[];
}

export function marketplaceHealth(plugin: MarketplacePlugin): MarketplaceHealthSummary {
  const { health } = plugin;
  const signals: HealthSignal[] = [
    {
      id: "hygiene",
      checks: [
        { id: "manifestValid", ok: health.manifestValid },
        { id: "hasReadme", ok: health.hasReadme },
        { id: "hasLicense", ok: health.hasLicense },
        { id: "hasTests", ok: health.hasTests },
        { id: "hasTypecheck", ok: health.hasTypecheckScript },
      ],
    },
    { id: "maintenance", checks: [{ id: "updatedRecently", ok: health.updatedRecently }] },
  ];
  const checks = signals.flatMap((signal) => signal.checks);
  const passed = checks.filter((check) => check.ok).length;
  const total = checks.length;
  // Four segments over six checks: all six fill the meter, none leaves one segment.
  const score = Math.max(1, Math.ceil((passed / total) * 4));
  let tone: ScorecardTone = "danger";
  if (score === 4) tone = "success";
  else if (score >= 2) tone = "warning";
  return { passed, total, score, tone, signals };
}

export interface MarketplaceSecurityReview extends ScorecardMeter {
  status: string;
  /** The scanned source: the repository commit or the published npm package. */
  scans: { kind: "repository" | "npm"; scan: MarketplaceSecurityScan }[];
  blockingFindings: number;
  advisoryFindings: number;
}

/**
 * The security scan as the scorecard's review. Null when the catalog sent no scan, so the UI
 * shows no meter instead of a false "reviewed" signal.
 */
export function marketplaceSecurityReview(
  plugin: MarketplacePlugin,
): MarketplaceSecurityReview | null {
  const scans = [
    ...(plugin.security ? [{ kind: "repository" as const, scan: plugin.security }] : []),
    ...(plugin.npmSecurity ? [{ kind: "npm" as const, scan: plugin.npmSecurity }] : []),
  ];
  if (scans.length === 0) return null;
  const blockingFindings = scans.reduce((sum, entry) => sum + entry.scan.blockingFindings, 0);
  const advisoryFindings = scans.reduce((sum, entry) => sum + entry.scan.advisoryFindings, 0);
  const failed = scans.find((entry) => entry.scan.status !== "passed");
  const status = failed ? failed.scan.status : "passed";
  if (blockingFindings > 0 || status === "failed") {
    return { status, scans, blockingFindings, advisoryFindings, score: 1, tone: "danger" };
  }
  if (status !== "passed") {
    return { status, scans, blockingFindings, advisoryFindings, score: 2, tone: "warning" };
  }
  if (advisoryFindings > 0) {
    return { status, scans, blockingFindings, advisoryFindings, score: 3, tone: "warning" };
  }
  return { status, scans, blockingFindings, advisoryFindings, score: 4, tone: "success" };
}

export interface MarketplaceUpdate {
  kind: "release" | "push";
  /** The npm version for a release; empty for a push. */
  label: string;
  at: string;
  url?: string;
}

/** What the catalog knows about updates: the latest npm release and the latest repository push. */
export function marketplaceUpdates(plugin: MarketplacePlugin): MarketplaceUpdate[] {
  const updates: MarketplaceUpdate[] = [];
  const npmPackage = plugin.npm?.package ?? plugin.package;
  if (plugin.npm?.version && plugin.npm.publishedAt) {
    updates.push({
      kind: "release",
      label: plugin.npm.version,
      at: plugin.npm.publishedAt,
      ...(npmPackage
        ? {
            url: `https://www.npmjs.com/package/${npmPackage}/v/${encodeURIComponent(plugin.npm.version)}`,
          }
        : {}),
    });
  }
  if (plugin.repoMeta.pushedAt) {
    updates.push({
      kind: "push",
      label: "",
      at: plugin.repoMeta.pushedAt,
      ...(plugin.url ? { url: plugin.url } : {}),
    });
  }
  return updates.sort((left, right) => Date.parse(right.at) - Date.parse(left.at));
}

const RELATED_LIMIT = 4;

/** Plugins that share a category, most shared categories first, then the most starred. */
export function relatedMarketplacePlugins(
  plugin: MarketplacePlugin,
  plugins: readonly MarketplacePlugin[],
  limit = RELATED_LIMIT,
): MarketplacePlugin[] {
  if (plugin.categories.length === 0) return [];
  const categories = new Set(plugin.categories);
  return plugins
    .filter((candidate) => candidate.id !== plugin.id)
    .map((candidate) => ({
      candidate,
      shared: candidate.categories.filter((category) => categories.has(category)).length,
    }))
    .filter((entry) => entry.shared > 0)
    .sort(
      (left, right) =>
        right.shared - left.shared ||
        right.candidate.repoMeta.stars - left.candidate.repoMeta.stars ||
        left.candidate.name.localeCompare(right.candidate.name),
    )
    .slice(0, limit)
    .map((entry) => entry.candidate);
}
