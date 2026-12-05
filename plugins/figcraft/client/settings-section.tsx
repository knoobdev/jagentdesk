import { useCallback, useState } from "react";
import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import type {
  FigcraftFigmaAccount,
  FigcraftStatus,
} from "@jagentdesk/protocol/figcraft/rpc-schemas";
import {
  Button,
  SettingsSection,
  StatusBadge,
  confirmDialog,
  getDesktopHost,
  settingsStyles,
  useHostFeature,
  useHostRuntimeClient,
  useHosts,
  type Theme,
} from "../../../packages/app/src/plugins/builtin/host-api";
import { errorText, useFigcraftStatus, useFigmaAccounts } from "./data";
import { accountNeedsSignIn, accountStateKey, signInNeedsRisk } from "./view-model";

type TFunction = ReturnType<typeof useTranslation>["t"];

// Settings → Plugins → FigCraft (spec 48.1, 48.2b, ADR-0089): one card like the Sentry and SigNoz
// cards — a one-line description with the install state, one row per Figma account, and "Sign in
// to Figma". The only way to add an account is the desktop "Sign in to Figma" window: its cookies
// and sync address go straight to the daemon's secret store and never come back.

function initials(handle: string): string {
  return (
    handle
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((word) => word[0]?.toUpperCase() ?? "")
      .join("") || "?"
  );
}

/** The host's name for "on the desktop app connected to {{host}}". */
export function useHostLabel(serverId: string): string {
  const hosts = useHosts();
  return hosts.find((host) => host.serverId === serverId)?.label ?? serverId;
}

function confirmRisk(t: TFunction): Promise<boolean> {
  return confirmDialog({
    title: t("figcraft.signIn.riskTitle"),
    message: t("figcraft.signIn.risk"),
    confirmLabel: t("figcraft.signIn.accept"),
    cancelLabel: t("figcraft.signIn.cancel"),
  });
}

/**
 * "Sign in to Figma" (ADR-0089): the risk dialog at the first sign-in on the host (or when the
 * daemon says it was not accepted), the desktop window, then `figcraft.figma.live.sign_in`.
 * `accountId` re-signs that account; without it the daemon adds one. `available` is false off
 * the desktop app.
 */
export function useFigmaSignIn(serverId: string): {
  available: boolean;
  busy: boolean;
  error: string | null;
  signIn: (input: { accountId: string | null; needsRisk: boolean }) => Promise<boolean>;
} {
  const { t } = useTranslation();
  const client = useHostRuntimeClient(serverId);
  const bridge = getDesktopHost()?.figmaLive ?? null;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const signIn = useCallback(
    async ({ accountId, needsRisk }: { accountId: string | null; needsRisk: boolean }) => {
      if (!client || !bridge) return false;
      setError(null);
      setBusy(true);
      try {
        if (needsRisk && !(await confirmRisk(t))) return false;
        const result = await bridge.signIn();
        if (!result.ok) {
          if (result.errorCode !== "cancelled") setError(result.message);
          return false;
        }
        const send = (acceptRisk: boolean) =>
          client.figcraft("figcraft.figma.live.sign_in.request", {
            accountId,
            ...(acceptRisk ? { acceptRisk: true } : {}),
            cookies: result.cookies,
            multiplayerUrl: result.multiplayerUrl,
            userAgent: result.userAgent,
          });
        let payload = await send(needsRisk);
        // Another client signed out the host's last account meanwhile: ask before it goes on.
        if (payload.errorCode === "risk_not_accepted" && !needsRisk) {
          if (!(await confirmRisk(t))) return false;
          payload = await send(true);
        }
        if (payload.error) {
          setError(payload.error);
          return false;
        }
        return true;
      } catch (caught) {
        setError(errorText(caught));
        return false;
      } finally {
        setBusy(false);
      }
    },
    [bridge, client, t],
  );
  return { available: bridge !== null, busy, error, signIn };
}

function AccountRow({
  serverId,
  account,
  hostLabel,
}: {
  serverId: string;
  account: FigcraftFigmaAccount;
  hostLabel: string;
}) {
  const { t } = useTranslation();
  const client = useHostRuntimeClient(serverId);
  const { available, busy, error, signIn } = useFigmaSignIn(serverId);
  const signedOut = accountNeedsSignIn(account.authState);
  const remove = useCallback(async () => {
    const confirmed = await confirmDialog({
      title: t("figcraft.settings.removeTitle", { name: account.handle }),
      message: t("figcraft.settings.removeMessage"),
      confirmLabel: t("figcraft.settings.remove"),
      destructive: true,
    });
    if (!confirmed) return;
    await client?.figcraft("figcraft.figma.accounts.remove.request", { accountId: account.id });
  }, [account.handle, account.id, client, t]);
  const pressRemove = useCallback(() => void remove(), [remove]);
  const pressSignIn = useCallback(
    () => void signIn({ accountId: account.id, needsRisk: false }),
    [account.id, signIn],
  );
  return (
    <View
      style={[settingsStyles.row, settingsStyles.rowBorder, styles.account]}
      testID={`figcraft-account-${account.id}`}
    >
      <View style={styles.accountHeader}>
        <View style={styles.avatar}>
          <Text style={styles.avatarText}>{initials(account.handle)}</Text>
        </View>
        <View style={styles.textColumn}>
          <Text style={settingsStyles.rowTitle} numberOfLines={1}>
            {account.handle}
          </Text>
          {account.email ? (
            <Text style={styles.hint} numberOfLines={1}>
              {account.email}
            </Text>
          ) : null}
          <Text
            style={signedOut ? styles.danger : styles.hint}
            testID={`figcraft-account-state-${account.id}`}
          >
            {t(accountStateKey(account.authState))}
          </Text>
        </View>
        <View style={styles.actions}>
          {signedOut && available ? (
            <Button
              size="sm"
              variant="secondary"
              onPress={pressSignIn}
              loading={busy}
              disabled={busy}
              testID={`figcraft-account-sign-in-${account.id}`}
            >
              {t("figcraft.signIn.again")}
            </Button>
          ) : null}
          <Button
            size="sm"
            variant="outline"
            onPress={pressRemove}
            disabled={busy}
            testID={`figcraft-account-remove-${account.id}`}
          >
            {t("figcraft.settings.remove")}
          </Button>
        </View>
      </View>
      {signedOut && !available ? (
        <Text style={[styles.hint, styles.indent]}>
          {t("figcraft.signIn.onDesktop", { host: hostLabel })}
        </Text>
      ) : null}
      {error ? <Text style={[styles.danger, styles.indent]}>{error}</Text> : null}
    </View>
  );
}

/** "Sign in to Figma" on the desktop app; elsewhere, where to do it. */
function AddAccountRow({
  serverId,
  accounts,
  loading,
  hostLabel,
}: {
  serverId: string;
  accounts: FigcraftFigmaAccount[];
  /** The account list is still loading: the risk dialog depends on it. */
  loading: boolean;
  hostLabel: string;
}) {
  const { t } = useTranslation();
  const { available, busy, error, signIn } = useFigmaSignIn(serverId);
  const needsRisk = signInNeedsRisk(accounts);
  const press = useCallback(() => void signIn({ accountId: null, needsRisk }), [needsRisk, signIn]);
  return (
    <View style={[settingsStyles.row, settingsStyles.rowBorder, styles.account]}>
      {available ? (
        <View style={styles.actions}>
          <Button
            variant="secondary"
            onPress={press}
            loading={busy}
            disabled={busy || loading}
            testID="figcraft-sign-in"
          >
            {t("figcraft.signIn.button")}
          </Button>
        </View>
      ) : (
        <Text style={styles.hint} testID="figcraft-sign-in-on-desktop">
          {t("figcraft.signIn.onDesktop", { host: hostLabel })}
        </Text>
      )}
      {error ? (
        <Text style={styles.danger} testID="figcraft-sign-in-error">
          {error}
        </Text>
      ) : null}
    </View>
  );
}

function installLabel(t: TFunction, status: FigcraftStatus): string {
  const version = t("figcraft.settings.install", { version: status.version });
  if (status.state === "ready") return `${version} · ${t("figcraft.install.ready")}`;
  if (status.state === "failed")
    return t("figcraft.install.failed", { reason: status.error ?? "" });
  if (status.state === "unsupported")
    return t("figcraft.install.unsupported", { os: status.os, arch: status.arch });
  return t("figcraft.install.downloading", { version: status.version });
}

export function FigcraftSettingsSection({ serverId }: { serverId: string }) {
  const { t } = useTranslation();
  const supported = useHostFeature(serverId, "figcraft");
  // COMPAT(figmaSignIn): hosts before v0.12.13 only know token/OAuth accounts; they get an
  // "Update the host" line instead of the account controls. Remove after 2027-06-01.
  const signInSupported = useHostFeature(serverId, "figmaSignIn");
  const hostLabel = useHostLabel(serverId);
  const { status, retry } = useFigcraftStatus(serverId);
  const { accounts, loading } = useFigmaAccounts(serverId);
  if (!supported) return null;
  let installVariant: "success" | "error" | "muted" = "muted";
  if (status?.state === "ready") installVariant = "success";
  else if (status?.state === "failed") installVariant = "error";
  return (
    <SettingsSection title={t("figcraft.settings.title")} testID="figcraft-settings">
      <View style={settingsStyles.card}>
        <View style={settingsStyles.row}>
          <Text style={[styles.hint, styles.flex]}>{t("figcraft.settings.description")}</Text>
          {status ? (
            <View testID="figcraft-install-state">
              <StatusBadge size="xs" label={installLabel(t, status)} variant={installVariant} />
            </View>
          ) : null}
        </View>
        {status?.state === "failed" ? (
          <View style={[settingsStyles.row, settingsStyles.rowBorder]}>
            <Text style={[settingsStyles.rowError, styles.flex]}>
              {t("figcraft.install.failed", { reason: status.error ?? "" })}
            </Text>
            <Button size="sm" variant="secondary" onPress={retry}>
              {t("figcraft.install.retry")}
            </Button>
          </View>
        ) : null}
        {signInSupported ? (
          <>
            {!loading && accounts.length === 0 ? (
              <View style={[settingsStyles.row, settingsStyles.rowBorder]}>
                <Text style={styles.hint}>{t("figcraft.settings.noAccounts")}</Text>
              </View>
            ) : null}
            {accounts.map((account) => (
              <AccountRow
                key={account.id}
                serverId={serverId}
                account={account}
                hostLabel={hostLabel}
              />
            ))}
            <AddAccountRow
              serverId={serverId}
              accounts={accounts}
              loading={loading}
              hostLabel={hostLabel}
            />
          </>
        ) : (
          <View style={[settingsStyles.row, settingsStyles.rowBorder]}>
            <Text style={styles.hint} testID="figcraft-update-host">
              {t("figcraft.signIn.updateHost", { host: hostLabel })}
            </Text>
          </View>
        )}
        <View style={[settingsStyles.row, settingsStyles.rowBorder]}>
          <Text style={styles.hint}>{t("figcraft.settings.license")}</Text>
        </View>
      </View>
    </SettingsSection>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  flex: { flex: 1, minWidth: 0 },
  textColumn: { flex: 1, minWidth: 0, gap: 2 },
  hint: { fontSize: 13, color: theme.colors.foregroundMuted },
  danger: { fontSize: 13, color: theme.colors.statusDanger },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: theme.spacing[2] },
  account: { flexDirection: "column", alignItems: "stretch", gap: theme.spacing[2] },
  accountHeader: { flexDirection: "row", alignItems: "center", gap: theme.spacing[3] },
  // Under the handle: the 28 px circle plus the row gap.
  indent: { paddingLeft: 28 + theme.spacing[3] },
  avatar: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: theme.colors.surface2,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: {
    fontSize: 11,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
  },
}));
