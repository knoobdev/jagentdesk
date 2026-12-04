import { useCallback, useEffect, useMemo, useState } from "react";
import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import type {
  FigcraftFigmaAccount,
  FigcraftStatus,
  FigcraftWriteAccess,
} from "@jagentdesk/protocol/figcraft/rpc-schemas";
import {
  Button,
  Field,
  FormTextInput,
  SegmentedControl,
  SettingsSection,
  StatusBadge,
  Switch,
  confirmDialog,
  getDesktopHost,
  openExternalUrl,
  settingsStyles,
  useHostFeature,
  useHostRuntimeClient,
  type Theme,
} from "../../../packages/app/src/plugins/builtin/host-api";
import { errorText, useFigcraftStatus, useFigmaAccounts } from "./data";
import { liveSyncNeedsSignIn, liveSyncStatusKey } from "./view-model";

// Settings → Plugins → FigCraft (spec 48.1, 48.2b): one card like the Sentry and SigNoz cards —
// a one-line description with the install state, one row per Figma account with its Live sync
// row, "Allow saving to Figma", and "Connect Figma" (Personal access token by default, or a
// private OAuth app with PKCE and the paste-URL fallback). Tokens and secrets go to the daemon
// only; nothing comes back.

function initials(handle: string): string {
  return handle
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase() ?? "")
    .join("");
}

interface ConnectParams {
  method: "token" | "oauth_begin" | "oauth_complete";
  token?: string;
  clientId?: string;
  clientSecret?: string;
  attemptId?: string;
  pastedUrl?: string;
}

const METHOD_OPTIONS = [
  { value: "token" as const, labelKey: "figcraft.settings.token" },
  { value: "oauth" as const, labelKey: "figcraft.settings.oauth" },
];

function ConnectForm({ serverId, onDone }: { serverId: string; onDone: () => void }) {
  const { t } = useTranslation();
  const client = useHostRuntimeClient(serverId);
  const [method, setMethod] = useState<"token" | "oauth">("token");
  const [token, setToken] = useState("");
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [attemptId, setAttemptId] = useState<string | null>(null);
  const [pasted, setPasted] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const options = useMemo(
    () => METHOD_OPTIONS.map((option) => ({ value: option.value, label: t(option.labelKey) })),
    [t],
  );
  const run = useCallback(
    async (params: ConnectParams) => {
      if (!client) return null;
      setBusy(true);
      setError(null);
      try {
        const payload = await client.figcraft("figcraft.figma.accounts.connect.request", params);
        if (payload.error) throw new Error(payload.error);
        return payload;
      } catch (caught) {
        setError(errorText(caught));
        return null;
      } finally {
        setBusy(false);
      }
    },
    [client],
  );
  const connectToken = useCallback(async () => {
    const payload = await run({ method: "token", token });
    if (payload?.account) onDone();
  }, [onDone, run, token]);
  const beginOAuth = useCallback(async () => {
    const payload = await run({ method: "oauth_begin", clientId, clientSecret });
    if (!payload?.authorizeUrl) return;
    setAttemptId(payload.attemptId);
    void openExternalUrl(payload.authorizeUrl);
  }, [clientId, clientSecret, run]);
  const finishOAuth = useCallback(async () => {
    if (!attemptId) return;
    const payload = await run({ method: "oauth_complete", attemptId, pastedUrl: pasted });
    if (payload?.account) onDone();
  }, [attemptId, onDone, pasted, run]);
  const pressToken = useCallback(() => void connectToken(), [connectToken]);
  const pressBegin = useCallback(() => void beginOAuth(), [beginOAuth]);
  const pressFinish = useCallback(() => void finishOAuth(), [finishOAuth]);
  return (
    <View style={styles.form} testID="figcraft-connect-form">
      <Field label={t("figcraft.settings.method")}>
        <SegmentedControl value={method} onValueChange={setMethod} options={options} size="sm" />
      </Field>
      {method === "token" ? (
        <Field label={t("figcraft.settings.token")} hint={t("figcraft.settings.tokenHelp")}>
          <FormTextInput
            value={token}
            onChangeText={setToken}
            size="sm"
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            placeholder={t("figcraft.settings.tokenPlaceholder")}
            testID="figcraft-token-input"
          />
        </Field>
      ) : (
        <>
          <Field label={t("figcraft.settings.clientId")}>
            <FormTextInput
              value={clientId}
              onChangeText={setClientId}
              size="sm"
              autoCapitalize="none"
              autoCorrect={false}
            />
          </Field>
          <Field label={t("figcraft.settings.clientSecret")}>
            <FormTextInput
              value={clientSecret}
              onChangeText={setClientSecret}
              size="sm"
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
            />
          </Field>
          {attemptId ? (
            <Field label={t("figcraft.settings.pasteUrl")}>
              <FormTextInput
                value={pasted}
                onChangeText={setPasted}
                size="sm"
                autoCapitalize="none"
                autoCorrect={false}
              />
            </Field>
          ) : null}
        </>
      )}
      {error ? <Text style={settingsStyles.rowError}>{error}</Text> : null}
      <View style={styles.actions}>
        {method === "token" ? (
          <Button
            size="sm"
            variant="default"
            disabled={busy || !token.trim()}
            loading={busy}
            onPress={pressToken}
            testID="figcraft-token-connect"
          >
            {t("figcraft.settings.connect")}
          </Button>
        ) : null}
        {method === "oauth" && !attemptId ? (
          <Button
            size="sm"
            variant="default"
            disabled={busy || !clientId.trim() || !clientSecret.trim()}
            loading={busy}
            onPress={pressBegin}
          >
            {t("figcraft.settings.signIn")}
          </Button>
        ) : null}
        {method === "oauth" && attemptId ? (
          <Button
            size="sm"
            variant="default"
            disabled={busy || !pasted.trim()}
            loading={busy}
            onPress={pressFinish}
          >
            {t("figcraft.settings.finish")}
          </Button>
        ) : null}
        <Button size="sm" variant="ghost" onPress={onDone} disabled={busy}>
          {t("figcraft.live.cancel")}
        </Button>
      </View>
    </View>
  );
}

/** "Allow saving to Figma" (spec 48.2b): a row with its state and a normal-size button. */
function WriteAccessRow({ serverId }: { serverId: string }) {
  const { t } = useTranslation();
  const client = useHostRuntimeClient(serverId);
  const [access, setAccess] = useState<FigcraftWriteAccess | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!client) return;
    void client.figcraft("figcraft.figma.write_access.get_status.request", {}).then((payload) => {
      setAccess(payload.access);
      return payload;
    });
  }, [client]);
  const begin = useCallback(async () => {
    if (!client) return;
    // The first time, the daemon downloads its pinned Codex transport ("Preparing Figma
    // connection…"), which can take minutes on a slow link.
    setAccess((current) => (current ? { ...current, state: "preparing", message: null } : current));
    const payload = await client.figcraft(
      "figcraft.figma.write_access.begin.request",
      {},
      { timeout: 30 * 60_000 },
    );
    setAccess(payload.access);
    setUrl(payload.authorizationUrl);
    if (payload.authorizationUrl) void openExternalUrl(payload.authorizationUrl);
  }, [client]);
  const pressBegin = useCallback(() => void begin(), [begin]);
  if (!access) return null;
  const label = t(`figcraft.settings.access.${access.state}`, {
    host: access.host,
    // The daemon sends "Unavailable: <reason>" whole; the reason is what follows.
    reason: (access.message ?? "").replace(/^Unavailable:\s*/, ""),
    message: access.message ?? "",
  });
  return (
    <View style={[settingsStyles.row, settingsStyles.rowBorder]} testID="figcraft-write-access">
      <View style={settingsStyles.rowContent}>
        <Text style={settingsStyles.rowTitle}>{t("figcraft.settings.allowSaving")}</Text>
        <Text style={settingsStyles.rowHint} testID="figcraft-write-access-state">
          {label}
        </Text>
        {url ? (
          <Text style={settingsStyles.rowHint}>
            {t("figcraft.settings.openSignIn", { host: access.host })}
          </Text>
        ) : null}
      </View>
      {access.state !== "ready" && access.state !== "preparing" ? (
        <Button size="sm" variant="secondary" onPress={pressBegin} testID="figcraft-allow-saving">
          {t("figcraft.settings.allowSaving")}
        </Button>
      ) : null}
    </View>
  );
}

/**
 * Live sync like the Figma app (spec 48.2b, unofficial, opt-in): a row in the account with the
 * label, the spec's description, the switch and a status line. Turning it on asks with the risk
 * dialog, then opens the desktop "Sign in to Figma" window at once; that window hands the web
 * session to the daemon. A Personal access token or OAuth token cannot drive Figma's sync
 * channel. Other clients say to sign in on the desktop app connected to this host.
 */
function LiveSyncRow({ serverId, account }: { serverId: string; account: FigcraftFigmaAccount }) {
  const { t } = useTranslation();
  const client = useHostRuntimeClient(serverId);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const desktop = getDesktopHost()?.figmaLive ?? null;
  const state = account.liveSync ?? "off";
  const signIn = useCallback(async () => {
    if (!client || !desktop) return;
    setError(null);
    const result = await desktop.signIn();
    if (!result.ok) {
      if (result.errorCode !== "cancelled") setError(result.message);
      return;
    }
    const payload = await client.figcraft("figcraft.figma.live.sign_in.request", {
      accountId: account.id,
      cookies: result.cookies,
      multiplayerUrl: result.multiplayerUrl,
      userAgent: result.userAgent,
    });
    setError(payload.error);
  }, [account.id, client, desktop]);
  const toggle = useCallback(
    async (on: boolean) => {
      if (!client) return;
      setError(null);
      setBusy(true);
      try {
        if (!on) {
          await client.figcraft("figcraft.figma.live.set_enabled.request", {
            accountId: account.id,
            enabled: false,
          });
          return;
        }
        const accepted = await confirmDialog({
          title: t("figcraft.live.title"),
          message: t("figcraft.live.risk"),
          confirmLabel: t("figcraft.live.accept"),
          cancelLabel: t("figcraft.live.cancel"),
        });
        if (!accepted) return;
        const payload = await client.figcraft("figcraft.figma.live.set_enabled.request", {
          accountId: account.id,
          enabled: true,
          acceptRisk: true,
        });
        if (payload.error) {
          setError(payload.error);
          return;
        }
        // Spec 48.2b: the sign-in window opens straight away, no extra button press.
        if (payload.account?.liveSync !== "on") await signIn();
      } catch (caught) {
        setError(errorText(caught));
      } finally {
        setBusy(false);
      }
    },
    [account.id, client, signIn, t],
  );
  const onToggle = useCallback((value: boolean) => void toggle(value), [toggle]);
  const pressSignIn = useCallback(() => void signIn(), [signIn]);
  const statusKey = liveSyncStatusKey(state);
  return (
    <View style={styles.subRow} testID={`figcraft-live-${account.id}`}>
      <View style={styles.subRowHeader}>
        <View style={styles.textColumn}>
          <Text style={settingsStyles.rowTitle}>{t("figcraft.live.title")}</Text>
          <Text style={styles.hint}>{t("figcraft.live.hint")}</Text>
          {statusKey ? (
            <Text
              style={state === "on" ? styles.statusOn : styles.hint}
              testID={`figcraft-live-state-${account.id}`}
            >
              {t(statusKey, { reason: account.liveSyncError ?? "" })}
            </Text>
          ) : null}
        </View>
        <Switch
          value={state !== "off"}
          onValueChange={onToggle}
          disabled={busy}
          accessibilityLabel={t("figcraft.live.title")}
          testID={`figcraft-live-switch-${account.id}`}
        />
      </View>
      {liveSyncNeedsSignIn(state) && desktop ? (
        <View style={styles.actions}>
          <Button
            size="sm"
            variant="secondary"
            onPress={pressSignIn}
            disabled={busy}
            testID="figcraft-live-sign-in"
          >
            {t("figcraft.live.signIn")}
          </Button>
        </View>
      ) : null}
      {liveSyncNeedsSignIn(state) && !desktop ? (
        <Text style={styles.hint}>{t("figcraft.live.signInOnDesktop")}</Text>
      ) : null}
      {error ? <Text style={settingsStyles.rowError}>{error}</Text> : null}
    </View>
  );
}

function initialsBadge(handle: string): string {
  return initials(handle) || "?";
}

function AccountRow({ serverId, account }: { serverId: string; account: FigcraftFigmaAccount }) {
  const { t } = useTranslation();
  const client = useHostRuntimeClient(serverId);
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
  const connected = account.authState !== "needs_reauth";
  return (
    <View
      style={[settingsStyles.row, settingsStyles.rowBorder, styles.account]}
      testID={`figcraft-account-${account.id}`}
    >
      <View style={styles.accountHeader}>
        <View style={styles.avatar}>
          <Text style={styles.avatarText}>{initialsBadge(account.handle)}</Text>
        </View>
        <View style={styles.textColumn}>
          <Text style={settingsStyles.rowTitle} numberOfLines={1}>
            {account.handle}
          </Text>
          <Text style={styles.hint} numberOfLines={1}>
            {[
              account.email,
              account.method === "oauth"
                ? t("figcraft.settings.oauth")
                : t("figcraft.settings.token"),
            ]
              .filter(Boolean)
              .join(" · ")}
          </Text>
        </View>
        <StatusBadge
          size="xs"
          label={connected ? t("figcraft.settings.connected") : t("figcraft.settings.needsReauth")}
          variant={connected ? "success" : "error"}
        />
      </View>
      <LiveSyncRow serverId={serverId} account={account} />
      <View style={styles.actions}>
        <Button
          size="sm"
          variant="ghost"
          onPress={pressRemove}
          testID={`figcraft-account-remove-${account.id}`}
        >
          {t("figcraft.settings.remove")}
        </Button>
      </View>
    </View>
  );
}

function installLabel(
  t: (key: string, values?: Record<string, string>) => string,
  status: FigcraftStatus,
): string {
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
  const { status, retry } = useFigcraftStatus(serverId);
  const { accounts, loading } = useFigmaAccounts(serverId);
  const [connecting, setConnecting] = useState(false);
  const startConnect = useCallback(() => setConnecting(true), []);
  const doneConnect = useCallback(() => setConnecting(false), []);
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
        {!loading && accounts.length === 0 ? (
          <View style={[settingsStyles.row, settingsStyles.rowBorder]}>
            <Text style={styles.hint}>{t("figcraft.settings.noAccounts")}</Text>
          </View>
        ) : null}
        {accounts.map((account) => (
          <AccountRow key={account.id} serverId={serverId} account={account} />
        ))}
        <View style={[settingsStyles.row, settingsStyles.rowBorder]}>
          {connecting ? (
            <ConnectForm serverId={serverId} onDone={doneConnect} />
          ) : (
            <Button
              size="sm"
              variant="secondary"
              onPress={startConnect}
              testID="figcraft-connect-figma"
            >
              {t("figcraft.settings.connect")}
            </Button>
          )}
        </View>
        <WriteAccessRow serverId={serverId} />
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
  statusOn: { fontSize: 13, color: theme.colors.statusSuccess },
  form: { flex: 1, gap: theme.spacing[3] },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: theme.spacing[2] },
  account: { flexDirection: "column", alignItems: "stretch", gap: theme.spacing[3] },
  accountHeader: { flexDirection: "row", alignItems: "center", gap: theme.spacing[3] },
  subRow: { gap: theme.spacing[2], paddingLeft: 40 },
  subRowHeader: { flexDirection: "row", alignItems: "center", gap: theme.spacing[3] },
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
