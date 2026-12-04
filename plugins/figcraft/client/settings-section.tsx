import { useCallback, useEffect, useMemo, useState } from "react";
import { Text, TextInput, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import type {
  FigcraftFigmaAccount,
  FigcraftStatus,
  FigcraftWriteAccess,
} from "@jagentdesk/protocol/figcraft/rpc-schemas";
import {
  Alert,
  Button,
  SegmentedControl,
  Switch,
  confirmDialog,
  getDesktopHost,
  openExternalUrl,
  useHostFeature,
  useHostRuntimeClient,
  type Theme,
} from "../../../packages/app/src/plugins/builtin/host-api";
import { errorText, useFigcraftStatus, useFigmaAccounts } from "./data";

// Settings → Plugins → FigCraft (spec 48.1, 48.2b): install state, Figma accounts (Personal
// access token by default, or a private OAuth app with PKCE and the paste-URL fallback), and
// "Allow saving to Figma". Tokens and secrets go to the daemon only; nothing comes back.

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
      <SegmentedControl value={method} onValueChange={setMethod} options={options} />
      {method === "token" ? (
        <>
          <Text style={styles.help}>{t("figcraft.settings.tokenHelp")}</Text>
          <TextInput
            value={token}
            onChangeText={setToken}
            secureTextEntry
            placeholder={t("figcraft.settings.tokenPlaceholder")}
            style={styles.input}
            testID="figcraft-token-input"
          />
          <Button
            variant="default"
            disabled={busy || !token.trim()}
            onPress={pressToken}
            testID="figcraft-token-connect"
          >
            {t("figcraft.settings.connect")}
          </Button>
        </>
      ) : (
        <>
          <TextInput
            value={clientId}
            onChangeText={setClientId}
            placeholder={t("figcraft.settings.clientId")}
            style={styles.input}
          />
          <TextInput
            value={clientSecret}
            onChangeText={setClientSecret}
            secureTextEntry
            placeholder={t("figcraft.settings.clientSecret")}
            style={styles.input}
          />
          <Button
            variant="default"
            disabled={busy || !clientId.trim() || !clientSecret.trim()}
            onPress={pressBegin}
          >
            {t("figcraft.settings.signIn")}
          </Button>
          {attemptId ? (
            <>
              <TextInput
                value={pasted}
                onChangeText={setPasted}
                placeholder={t("figcraft.settings.pasteUrl")}
                style={styles.input}
              />
              <Button variant="outline" disabled={busy || !pasted.trim()} onPress={pressFinish}>
                {t("figcraft.settings.finish")}
              </Button>
            </>
          ) : null}
        </>
      )}
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
}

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
    <View style={styles.block} testID="figcraft-write-access">
      <Text style={styles.heading}>{t("figcraft.settings.allowSaving")}</Text>
      <Text style={styles.value} testID="figcraft-write-access-state">
        {label}
      </Text>
      {access.state !== "ready" && access.state !== "preparing" ? (
        <Button size="sm" variant="outline" onPress={pressBegin} testID="figcraft-allow-saving">
          {t("figcraft.settings.allowSaving")}
        </Button>
      ) : null}
      {url ? (
        <Text style={styles.help}>{t("figcraft.settings.openSignIn", { host: access.host })}</Text>
      ) : null}
    </View>
  );
}

/**
 * Live sync like the Figma app (spec 48.2b, unofficial, opt-in): the switch asks with the risk
 * dialog first, then the desktop "Sign in to Figma" window hands the session to the daemon.
 * Other clients say to sign in on the desktop app connected to this host.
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
        await signIn();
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
  let status: string | null = null;
  if (state === "on") status = t("figcraft.live.on");
  else if (state === "sign_in_again") status = t("figcraft.live.signInAgain");
  else if (state === "unavailable")
    status = t("figcraft.live.unavailable", { reason: account.liveSyncError ?? "" });
  return (
    <View style={styles.liveRow} testID={`figcraft-live-${account.id}`}>
      <View style={styles.liveHeader}>
        <Text style={styles.value}>{t("figcraft.live.title")}</Text>
        <Switch
          value={state !== "off"}
          onValueChange={onToggle}
          disabled={busy}
          accessibilityLabel={t("figcraft.live.title")}
        />
      </View>
      {status ? (
        <Text style={styles.help} testID={`figcraft-live-state-${account.id}`}>
          {status}
        </Text>
      ) : null}
      {(state === "sign_in_again" || state === "unavailable") && desktop ? (
        <Button size="sm" variant="outline" onPress={pressSignIn} testID="figcraft-live-sign-in">
          {t("figcraft.live.signIn")}
        </Button>
      ) : null}
      {(state === "sign_in_again" || state === "unavailable") && !desktop ? (
        <Text style={styles.help}>{t("figcraft.live.signInOnDesktop")}</Text>
      ) : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
}

function AccountRow({ serverId, account }: { serverId: string; account: FigcraftFigmaAccount }) {
  const { t } = useTranslation();
  const client = useHostRuntimeClient(serverId);
  const remove = useCallback(() => {
    void client?.figcraft("figcraft.figma.accounts.remove.request", { accountId: account.id });
  }, [account.id, client]);
  return (
    <View style={styles.account} testID={`figcraft-account-${account.id}`}>
      <View style={styles.avatar}>
        <Text style={styles.avatarText}>{initials(account.handle)}</Text>
      </View>
      <View style={styles.flex}>
        <Text style={styles.value}>{account.handle}</Text>
        <Text style={styles.help}>{account.email ?? account.method}</Text>
      </View>
      {account.authState === "needs_reauth" ? (
        <Alert variant="warning" title={t("figcraft.settings.needsReauth")} />
      ) : null}
      <Button size="sm" variant="ghost" onPress={remove}>
        {t("figcraft.settings.remove")}
      </Button>
    </View>
  );
}

function AccountBlock({ serverId, account }: { serverId: string; account: FigcraftFigmaAccount }) {
  return (
    <View style={styles.block}>
      <AccountRow serverId={serverId} account={account} />
      <LiveSyncRow serverId={serverId} account={account} />
    </View>
  );
}

function installLine(
  t: (key: string, values?: Record<string, string>) => string,
  status: FigcraftStatus,
) {
  if (status.state === "ready") return t("figcraft.install.ready");
  if (status.state === "failed")
    return t("figcraft.install.failed", { reason: status.error ?? "" });
  return status.state;
}

export function FigcraftSettingsSection({ serverId }: { serverId: string }) {
  const { t } = useTranslation();
  const supported = useHostFeature(serverId, "figcraft");
  const { status, retry } = useFigcraftStatus(serverId);
  const { accounts } = useFigmaAccounts(serverId);
  const [connecting, setConnecting] = useState(false);
  const startConnect = useCallback(() => setConnecting(true), []);
  const doneConnect = useCallback(() => setConnecting(false), []);
  if (!supported) return null;
  return (
    <View style={styles.root} testID="figcraft-settings">
      <Text style={styles.title}>{t("figcraft.settings.title")}</Text>
      {status ? (
        <Text style={styles.value}>
          {t("figcraft.settings.install", { version: status.version })}
          {" · "}
          {installLine(t, status)}
        </Text>
      ) : null}
      {status?.state === "failed" ? (
        <Button size="sm" variant="outline" onPress={retry}>
          {t("figcraft.install.retry")}
        </Button>
      ) : null}
      <View style={styles.block}>
        <Text style={styles.heading}>{t("figcraft.settings.accounts")}</Text>
        {accounts.length === 0 ? (
          <Text style={styles.help}>{t("figcraft.settings.noAccounts")}</Text>
        ) : null}
        {accounts.map((account) => (
          <AccountBlock key={account.id} serverId={serverId} account={account} />
        ))}
        {connecting ? (
          <ConnectForm serverId={serverId} onDone={doneConnect} />
        ) : (
          <Button
            size="sm"
            variant="default"
            onPress={startConnect}
            testID="figcraft-connect-figma"
          >
            {t("figcraft.settings.connect")}
          </Button>
        )}
      </View>
      <WriteAccessRow serverId={serverId} />
      <Text style={styles.help}>{t("figcraft.settings.license")}</Text>
    </View>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  root: { gap: theme.spacing[3], paddingVertical: theme.spacing[3] },
  title: { fontSize: 16, fontWeight: theme.fontWeight.semibold, color: theme.colors.foreground },
  block: { gap: theme.spacing[2] },
  heading: {
    fontSize: 13,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foregroundMuted,
  },
  value: { fontSize: 14, color: theme.colors.foreground },
  help: { fontSize: 12, color: theme.colors.foregroundMuted },
  error: { fontSize: 13, color: theme.colors.destructive },
  form: { gap: theme.spacing[2], maxWidth: 480 },
  input: {
    height: 34,
    paddingHorizontal: theme.spacing[2],
    borderRadius: theme.borderRadius.md,
    borderWidth: 1,
    borderColor: theme.colors.border,
    color: theme.colors.foreground,
    fontSize: 13,
  },
  account: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2] },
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
  flex: { flex: 1, minWidth: 0 },
  liveRow: { gap: theme.spacing[1], paddingLeft: 36, alignItems: "flex-start" },
  liveHeader: { flexDirection: "row", alignItems: "center", gap: theme.spacing[3] },
}));
