import { Text, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { AlertTriangle } from "lucide-react-native";
import type { McpInstallCard } from "@jagentdesk/protocol/mcp-manager/rpc-schemas";
import { readInstallCard } from "./model";
import {
  CODE_SURFACE_DATASET,
  ExternalLink,
  type BuiltinPermissionCard,
  type Theme,
} from "../../../packages/app/src/plugins/builtin/host-api";

// The install approval card (spec 46.3). In chat it is the body of core's permission card, which
// keeps the title ("Install {{name}} MCP?") and the Install / Cancel buttons, so it is listed in
// pending permissions and answerable from any device. Settings → "Add MCP server" shows the same
// body.

export const installPermissionCard: BuiltinPermissionCard<McpInstallCard> = {
  match: readInstallCard,
  Body: ({ match }) => <McpInstallCardBody card={match} />,
};

export function McpInstallCardBody({ card }: { card: McpInstallCard }) {
  const { t } = useTranslation();
  const remote = card.transport === "remote";
  return (
    <View style={styles.rows} testID="mcp-install-card">
      {card.official ? null : (
        <View style={styles.warning} testID="mcp-install-card-unofficial">
          <ThemedWarningIcon size={14} uniProps={warningColor} />
          <Text style={styles.warningText}>{t("mcpManager.install.notOfficial")}</Text>
        </View>
      )}
      {card.publisher ? (
        <Row label={t("mcpManager.install.publisher")}>
          <Text style={styles.value}>{card.publisher}</Text>
        </Row>
      ) : null}
      {card.sourceUrl ? (
        <Row label={t("mcpManager.install.source")}>
          <ExternalLink href={card.sourceUrl} label={card.sourceUrl} testID="mcp-install-source" />
        </Row>
      ) : null}
      <Row label={t("mcpManager.install.type")}>
        <Text style={styles.value}>
          {remote ? t("mcpManager.install.remoteServer") : t("mcpManager.install.localCommand")}
        </Text>
      </Row>
      {remote && card.url ? (
        <Row label={t("mcpManager.install.url")}>
          <Code text={card.url} testID="mcp-install-url" />
        </Row>
      ) : null}
      {!remote && card.command ? (
        <Row label={t("mcpManager.install.runs")}>
          <Code text={card.command} testID="mcp-install-command" />
        </Row>
      ) : null}
      {card.needs.length > 0 ? (
        <Row label={t("mcpManager.install.needs")}>
          <Text style={styles.value}>{card.needs.join(", ")}</Text>
        </Row>
      ) : null}
      <Text style={styles.host}>{t("mcpManager.install.runsOn", { host: card.host })}</Text>
    </View>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <View style={styles.row}>
      <Text style={styles.label}>{label}</Text>
      <View style={styles.rowValue}>{children}</View>
    </View>
  );
}

function Code({ text, testID }: { text: string; testID: string }) {
  return (
    <View style={styles.code}>
      <Text selectable style={styles.codeText} dataSet={CODE_SURFACE_DATASET} testID={testID}>
        {text}
      </Text>
    </View>
  );
}

const ThemedWarningIcon = withUnistyles(AlertTriangle);
const warningColor = (theme: Theme) => ({ color: theme.colors.statusWarning });

const styles = StyleSheet.create((theme) => ({
  rows: { gap: theme.spacing[2] },
  row: { flexDirection: "row", alignItems: "flex-start", gap: theme.spacing[3] },
  label: {
    width: 72,
    fontSize: theme.fontSize.sm,
    lineHeight: 20,
    color: theme.colors.foregroundMuted,
  },
  rowValue: { flex: 1, minWidth: 0 },
  value: { fontSize: theme.fontSize.sm, lineHeight: 20, color: theme.colors.foreground },
  code: {
    borderWidth: theme.borderWidth[1],
    borderColor: theme.colors.border,
    borderRadius: theme.borderRadius.base,
    backgroundColor: theme.colors.surface2,
    paddingHorizontal: theme.spacing[2],
    paddingVertical: theme.spacing[1],
  },
  codeText: {
    fontFamily: theme.fontFamily.mono,
    fontSize: theme.fontSize.code,
    lineHeight: 18,
    color: theme.colors.foreground,
  },
  host: { fontSize: theme.fontSize.sm, lineHeight: 20, color: theme.colors.foregroundMuted },
  warning: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2] },
  warningText: { fontSize: theme.fontSize.sm, lineHeight: 20, color: theme.colors.statusWarning },
}));
