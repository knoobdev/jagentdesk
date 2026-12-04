import { useCallback } from "react";
import { Pressable, Text, View } from "react-native";
import { AlertTriangle, CheckCircle2, CircleX, Star } from "lucide-react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { ExternalLink } from "@/components/ui/external-link";
import type { Theme } from "@/styles/theme";
import type { MarketplacePlugin } from "@/marketplace/catalog";
import {
  marketplaceHealth,
  marketplaceSecurityReview,
  marketplaceUpdates,
  type HealthCheckId,
  type MarketplaceSecurityReview,
  type ScorecardTone,
} from "@/marketplace/scorecard";

// Paseo #11563/#11691 (app part) on JAgentDesk's Marketplace detail sheet: a Health and Review
// glance, the scorecard, the updates the catalog knows about, and related plugins.

const ThemedCheck = withUnistyles(CheckCircle2);
const ThemedMissing = withUnistyles(CircleX);
const ThemedWarn = withUnistyles(AlertTriangle);
const ThemedStar = withUnistyles(Star);
const successColor = (theme: Theme) => ({ color: theme.colors.statusSuccess });
const warningColor = (theme: Theme) => ({ color: theme.colors.statusWarning });
const mutedColor = (theme: Theme) => ({ color: theme.colors.foregroundMuted });

type Translate = ReturnType<typeof useTranslation>["t"];

const HEALTH_CHECK_LABEL_KEYS: Record<HealthCheckId, string> = {
  manifestValid: "marketplace.health.manifestValid",
  hasReadme: "marketplace.health.hasReadme",
  hasLicense: "marketplace.health.hasLicense",
  hasTests: "marketplace.health.hasTests",
  hasTypecheck: "marketplace.health.hasTypecheck",
  updatedRecently: "marketplace.health.updatedRecently",
};

function formatDate(value: string | undefined, language: string): string | null {
  if (!value) return null;
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return null;
  return new Date(time).toLocaleDateString(language, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function toneSegmentStyle(tone: ScorecardTone) {
  if (tone === "success") return styles.segSuccess;
  if (tone === "warning") return styles.segWarning;
  return styles.segDanger;
}

function toneTextStyle(tone: ScorecardTone) {
  if (tone === "success") return styles.textSuccess;
  if (tone === "warning") return styles.textWarning;
  return styles.textDanger;
}

export function SemaphoreBar({ score, tone }: { score: number; tone: ScorecardTone }) {
  const clamped = Math.max(0, Math.min(4, Math.round(score)));
  const fill = toneSegmentStyle(tone);
  return (
    <View style={styles.meter} accessible={false}>
      {[1, 2, 3, 4].map((index) => (
        <View key={index} style={[styles.seg, index <= clamped ? fill : styles.segEmpty]} />
      ))}
    </View>
  );
}

function reviewStatusLabel(status: string, t: Translate): string {
  if (status === "passed") return t("marketplace.scorecard.reviewStatuses.passed");
  if (status === "failed") return t("marketplace.scorecard.reviewStatuses.failed");
  return status;
}

/** Health and Review side by side; Review only when the catalog sent a security scan. */
export function ScorecardGlance({ plugin }: { plugin: MarketplacePlugin }) {
  const { t } = useTranslation();
  const health = marketplaceHealth(plugin);
  const review = marketplaceSecurityReview(plugin);
  return (
    <View style={styles.glanceRow} testID="marketplace-scorecard-glance">
      <View style={styles.glanceCard} testID="marketplace-glance-health">
        <View style={styles.glanceTop}>
          <Text style={styles.glanceLabel}>{t("marketplace.scorecard.health")}</Text>
          <Text style={[styles.glanceValue, toneTextStyle(health.tone)]}>
            {t("marketplace.scorecard.checksPassed", {
              passed: health.passed,
              total: health.total,
            })}
          </Text>
        </View>
        <SemaphoreBar score={health.score} tone={health.tone} />
      </View>
      {review ? (
        <View style={styles.glanceCard} testID="marketplace-glance-review">
          <View style={styles.glanceTop}>
            <Text style={styles.glanceLabel}>{t("marketplace.scorecard.review")}</Text>
            <Text style={[styles.glanceValue, toneTextStyle(review.tone)]}>
              {reviewStatusLabel(review.status, t)}
            </Text>
          </View>
          <SemaphoreBar score={review.score} tone={review.tone} />
        </View>
      ) : null}
    </View>
  );
}

function CheckRow({ label, ok }: { label: string; ok: boolean }) {
  return (
    <View style={styles.checkRow}>
      {ok ? (
        <ThemedCheck size={15} uniProps={successColor} />
      ) : (
        <ThemedMissing size={15} uniProps={mutedColor} />
      )}
      <Text style={ok ? styles.checkOk : styles.checkMissing}>{label}</Text>
    </View>
  );
}

function ReviewScanRows({ review, t }: { review: MarketplaceSecurityReview; t: Translate }) {
  const { i18n } = useTranslation();
  return (
    <>
      {review.scans.map(({ kind, scan }) => {
        const scanned = formatDate(scan.scannedAt, i18n.language);
        const target =
          kind === "npm"
            ? t("marketplace.scorecard.npmScan", { version: scan.version ?? "" })
            : t("marketplace.scorecard.repositoryScan", {
                commit: scan.commit ? scan.commit.slice(0, 7) : "",
              });
        const findings = scan.blockingFindings + scan.advisoryFindings;
        return (
          <View key={kind} style={styles.scanRow}>
            {scan.status === "passed" && findings === 0 ? (
              <ThemedCheck size={15} uniProps={successColor} />
            ) : (
              <ThemedWarn size={15} uniProps={warningColor} />
            )}
            <View style={styles.scanText}>
              <Text style={styles.checkOk}>{target}</Text>
              <Text style={styles.scanDetail}>
                {t("marketplace.scorecard.findings", {
                  blocking: scan.blockingFindings,
                  advisory: scan.advisoryFindings,
                })}
                {scanned ? ` · ${t("marketplace.scorecard.scannedOn", { date: scanned })}` : ""}
              </Text>
            </View>
          </View>
        );
      })}
    </>
  );
}

export function ScorecardSection({ plugin }: { plugin: MarketplacePlugin }) {
  const { t } = useTranslation();
  const health = marketplaceHealth(plugin);
  const review = marketplaceSecurityReview(plugin);
  return (
    <View style={styles.section} testID="marketplace-scorecard">
      <Text style={styles.sectionTitle}>{t("marketplace.scorecard.title")}</Text>
      <View style={styles.divider} />
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <Text style={styles.cardTitle}>{t("marketplace.scorecard.health")}</Text>
          <View style={styles.headerMeter}>
            <SemaphoreBar score={health.score} tone={health.tone} />
          </View>
        </View>
        {health.signals.map((signal) => (
          <View key={signal.id} style={styles.signal}>
            <Text style={styles.signalLabel}>
              {t(`marketplace.scorecard.signals.${signal.id}`)}
            </Text>
            {signal.checks.map((check) => (
              <CheckRow key={check.id} label={t(HEALTH_CHECK_LABEL_KEYS[check.id])} ok={check.ok} />
            ))}
          </View>
        ))}
      </View>
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <Text style={styles.cardTitle}>{t("marketplace.scorecard.review")}</Text>
          {review ? (
            <View style={styles.headerMeter}>
              <SemaphoreBar score={review.score} tone={review.tone} />
            </View>
          ) : null}
        </View>
        {review ? (
          <ReviewScanRows review={review} t={t} />
        ) : (
          <Text style={styles.scanDetail}>{t("marketplace.scorecard.noReview")}</Text>
        )}
        <Text style={styles.caption}>{t("marketplace.scorecard.reviewCaption")}</Text>
      </View>
    </View>
  );
}

export function UpdatesSection({ plugin }: { plugin: MarketplacePlugin }) {
  const { t, i18n } = useTranslation();
  const updates = marketplaceUpdates(plugin);
  if (updates.length === 0) return null;
  return (
    <View style={styles.section} testID="marketplace-updates">
      <Text style={styles.sectionTitle}>{t("marketplace.updates.title")}</Text>
      <View style={styles.divider} />
      {updates.map((update) => {
        const date = formatDate(update.at, i18n.language) ?? update.at;
        const label =
          update.kind === "release"
            ? t("marketplace.updates.release", { version: update.label })
            : t("marketplace.updates.push");
        return (
          <View key={update.kind} style={styles.updateRow}>
            <View style={styles.scanText}>
              <Text style={styles.checkOk}>{label}</Text>
              <Text style={styles.scanDetail}>{date}</Text>
            </View>
            {update.url ? (
              <ExternalLink href={update.url} label={t("marketplace.updates.open")} />
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

function RelatedCard({
  plugin,
  onOpen,
}: {
  plugin: MarketplacePlugin;
  onOpen: (plugin: MarketplacePlugin) => void;
}) {
  const handlePress = useCallback(() => onOpen(plugin), [onOpen, plugin]);
  return (
    <Pressable
      onPress={handlePress}
      accessibilityRole="button"
      accessibilityLabel={plugin.name}
      style={styles.relatedCard}
      testID={`marketplace-related-${plugin.id}`}
    >
      <Text style={styles.relatedName} numberOfLines={1}>
        {plugin.name}
      </Text>
      {plugin.description ? (
        <Text style={styles.relatedDescription} numberOfLines={2}>
          {plugin.description}
        </Text>
      ) : null}
      <View style={styles.relatedStars}>
        <ThemedStar size={12} uniProps={mutedColor} />
        <Text style={styles.scanDetail}>{plugin.repoMeta.stars}</Text>
      </View>
    </Pressable>
  );
}

export function RelatedPluginsSection({
  plugins,
  onOpen,
}: {
  plugins: readonly MarketplacePlugin[];
  onOpen: (plugin: MarketplacePlugin) => void;
}) {
  const { t } = useTranslation();
  if (plugins.length === 0) return null;
  return (
    <View style={styles.section} testID="marketplace-related">
      <Text style={styles.sectionTitle}>{t("marketplace.related.title")}</Text>
      <View style={styles.divider} />
      <View style={styles.relatedGrid}>
        {plugins.map((plugin) => (
          <RelatedCard key={plugin.id} plugin={plugin} onOpen={onOpen} />
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  section: { gap: theme.spacing[2] },
  sectionTitle: {
    fontSize: theme.fontSize.sm,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
  },
  divider: { height: theme.borderWidth[1], backgroundColor: theme.colors.border },
  glanceRow: { flexDirection: "row", gap: theme.spacing[2] },
  glanceCard: {
    flex: 1,
    minWidth: 0,
    gap: theme.spacing[1.5],
    padding: theme.spacing[3],
    borderRadius: theme.borderRadius.lg,
    borderWidth: theme.borderWidth[1],
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
  },
  glanceTop: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "baseline",
    gap: theme.spacing[2],
  },
  glanceLabel: { fontSize: theme.fontSize.xs, color: theme.colors.foregroundMuted },
  glanceValue: { fontSize: theme.fontSize.xs, fontWeight: theme.fontWeight.semibold },
  meter: { flexDirection: "row", gap: 3 },
  seg: { flex: 1, height: 4, borderRadius: 2 },
  segEmpty: { backgroundColor: theme.colors.surface3 },
  segSuccess: { backgroundColor: theme.colors.statusSuccess },
  segWarning: { backgroundColor: theme.colors.statusWarning },
  segDanger: { backgroundColor: theme.colors.statusDanger },
  textSuccess: { color: theme.colors.statusSuccess },
  textWarning: { color: theme.colors.statusWarning },
  textDanger: { color: theme.colors.statusDanger },
  card: {
    gap: theme.spacing[2],
    padding: theme.spacing[3],
    borderRadius: theme.borderRadius.lg,
    borderWidth: theme.borderWidth[1],
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
  },
  cardHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: theme.spacing[3],
  },
  cardTitle: {
    fontSize: theme.fontSize.sm,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foreground,
    minWidth: 96,
  },
  // A row gives the meter no width of its own; the segments share this one.
  headerMeter: { width: 120 },
  signal: { gap: theme.spacing[1.5] },
  signalLabel: {
    fontSize: theme.fontSize.xs,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foregroundMuted,
  },
  checkRow: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2] },
  checkOk: { fontSize: theme.fontSize.xs, color: theme.colors.foreground },
  checkMissing: { fontSize: theme.fontSize.xs, color: theme.colors.foregroundMuted },
  scanRow: { flexDirection: "row", alignItems: "flex-start", gap: theme.spacing[2] },
  scanText: { flex: 1, minWidth: 0, gap: 2 },
  scanDetail: { fontSize: theme.fontSize.xs, color: theme.colors.foregroundMuted },
  caption: { fontSize: theme.fontSize.xs, color: theme.colors.foregroundExtraMuted },
  updateRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: theme.spacing[3],
  },
  relatedGrid: { flexDirection: "row", flexWrap: "wrap", gap: theme.spacing[2] },
  relatedCard: {
    flexBasis: { xs: "100%", md: "48%" },
    flexGrow: 1,
    gap: theme.spacing[1],
    padding: theme.spacing[3],
    borderRadius: theme.borderRadius.lg,
    borderWidth: theme.borderWidth[1],
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
  },
  relatedName: {
    fontSize: theme.fontSize.sm,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foreground,
  },
  relatedDescription: { fontSize: theme.fontSize.xs, color: theme.colors.foregroundMuted },
  relatedStars: { flexDirection: "row", alignItems: "center", gap: theme.spacing[1] },
}));
