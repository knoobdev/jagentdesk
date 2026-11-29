import { useCallback, useEffect, useMemo, useState } from "react";
import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import type {
  SentryConnection,
  SentryOAuthApp,
  SentryOrganizationRef,
} from "@jagentdesk/protocol/sentry/rpc-schemas";
import {
  Button,
  Clipboard,
  Field,
  FormTextInput,
  SegmentedControl,
  SettingsSection,
  StatusBadge,
  Switch,
  confirmDialog,
  openExternalUrl,
  settingsStyles,
  useHostRuntimeClient,
  useToast,
  type Theme,
} from "../../../packages/app/src/plugins/builtin/host-api";
import { cancelBrowserSignIn, getSentrySignInBridge, startBrowserSignIn } from "./sign-in";
import { useSentryConnections } from "./use-connections";

// Settings → Host → Plugins → Sentry (spec 44.1): list, add, sign in again, organization, access,
// PII switch, check, default, remove. "Sign in with browser" needs the desktop app (ADR-0070 §2);
// the phone lists and uses the connections the daemon keeps, or adds one with an auth token.

type Method = "browser" | "token";

function statusVariant(status: string): "success" | "error" | "muted" {
  if (status === "connected") return "success";
  if (status === "checking") return "muted";
  return "error";
}

type Client = NonNullable<ReturnType<typeof useHostRuntimeClient>>;

/** Runs a browser sign-in and reports the outcome; returns null on success or cancel. */
function useBrowserSignIn(serverId: string) {
  const client = useHostRuntimeClient(serverId);
  const bridge = getSentrySignInBridge();
  const [pending, setPending] = useState<{ flowId: string | null; userCode: string | null } | null>(
    null,
  );
  const signIn = useCallback(
    async (connectionId: string): Promise<{ ok: boolean; cancelled: boolean; message: string }> => {
      if (!client || !bridge) return { ok: false, cancelled: true, message: "" };
      const handle = await startBrowserSignIn(client, bridge, connectionId);
      setPending({ flowId: handle.flowId, userCode: handle.userCode });
      try {
        const outcome = await handle.result;
        return outcome.ok
          ? { ok: true, cancelled: false, message: "" }
          : { ok: false, cancelled: outcome.cancelled, message: outcome.message };
      } finally {
        setPending(null);
      }
    },
    [bridge, client],
  );
  const cancel = useCallback(async () => {
    if (client && pending?.flowId) await cancelBrowserSignIn(client, pending.flowId);
  }, [client, pending]);
  return { available: Boolean(client && bridge), pending, signIn, cancel };
}

export function SentrySettingsSection({ serverId }: { serverId: string }) {
  const { t } = useTranslation();
  const state = useSentryConnections(serverId);
  const [adding, setAdding] = useState(false);
  const startAdding = useCallback(() => setAdding(true), []);
  const stopAdding = useCallback(() => setAdding(false), []);
  return (
    <SettingsSection title={t("sentry.settings.title")} testID="sentry-settings">
      <View style={settingsStyles.card}>
        <View style={settingsStyles.row}>
          <Text style={styles.hint}>{t("sentry.settings.description")}</Text>
        </View>
        {state.error ? (
          <View style={[settingsStyles.row, settingsStyles.rowBorder]}>
            <Text style={settingsStyles.rowError}>{state.error}</Text>
          </View>
        ) : null}
        {!state.loading && state.connections.length === 0 ? (
          <View style={[settingsStyles.row, settingsStyles.rowBorder]}>
            <Text style={styles.hint} testID="sentry-settings-empty">
              {t("sentry.settings.empty")}
            </Text>
          </View>
        ) : null}
        {state.connections.map((connection) => (
          <ConnectionRow key={connection.id} serverId={serverId} connection={connection} />
        ))}
        <View style={[settingsStyles.row, settingsStyles.rowBorder]}>
          {adding ? (
            <AddConnectionForm serverId={serverId} onDone={stopAdding} />
          ) : (
            <Button
              size="sm"
              variant="secondary"
              onPress={startAdding}
              testID="sentry-settings-add"
            >
              {t("sentry.settings.add")}
            </Button>
          )}
        </View>
      </View>
    </SettingsSection>
  );
}

function useRunner() {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const run = useCallback(
    async (action: string, work: () => Promise<string | null>) => {
      setBusy(action);
      try {
        const error = await work();
        if (error) toast.error(error);
      } catch (caught) {
        toast.error(caught instanceof Error ? caught.message : String(caught));
      } finally {
        setBusy(null);
      }
    },
    [toast],
  );
  return { busy, run };
}

// oxlint-disable-next-line max-lines-per-function
function ConnectionRow({
  serverId,
  connection,
}: {
  serverId: string;
  connection: SentryConnection;
}) {
  const { t } = useTranslation();
  const client = useHostRuntimeClient(serverId);
  const browser = useBrowserSignIn(serverId);
  const { busy, run } = useRunner();
  const [organizations, setOrganizations] = useState<SentryOrganizationRef[] | null>(null);

  const signIn = useCallback(
    () =>
      run("sign-in", async () => {
        const outcome = await browser.signIn(connection.id);
        if (outcome.ok) return null;
        if (outcome.cancelled) return outcome.message ? t("sentry.settings.signInCancelled") : null;
        return t("sentry.settings.signInFailed", { reason: outcome.message });
      }),
    [browser, connection.id, run, t],
  );
  const request = useCallback(
    (action: string, send: (api: Client) => Promise<{ error: string | null }>): Promise<void> =>
      run(action, async () => {
        if (!client) return null;
        return (await send(client)).error;
      }),
    [client, run],
  );
  const check = useCallback(
    () =>
      request("check", (api) =>
        api.sentry("sentry.connections.check.request", { id: connection.id }),
      ),
    [connection.id, request],
  );
  const makeDefault = useCallback(
    () =>
      request("default", (api) =>
        api.sentry("sentry.connections.set_default.request", { id: connection.id }),
      ),
    [connection.id, request],
  );
  const loadOrganizations = useCallback(
    () =>
      run("organizations", async () => {
        if (!client) return null;
        const result = await client.sentry("sentry.connections.organizations.request", {
          id: connection.id,
        });
        setOrganizations(result.organizations);
        return result.error;
      }),
    [client, connection.id, run],
  );
  const save = useCallback(
    (patch: { organization?: string; showPiiToAgents?: boolean }) =>
      request("save", (api) =>
        api.sentry("sentry.connections.save.request", {
          connection: {
            id: connection.id,
            name: connection.name,
            url: connection.url,
            authMethod: connection.authMethod,
            ...patch,
          },
        }),
      ),
    [connection.authMethod, connection.id, connection.name, connection.url, request],
  );
  const pickOrganization = useCallback(
    async (slug: string) => {
      await save({ organization: slug });
      setOrganizations(null);
    },
    [save],
  );
  const togglePii = useCallback((value: boolean) => void save({ showPiiToAgents: value }), [save]);
  const remove = useCallback(async () => {
    const confirmed = await confirmDialog({
      title: t("sentry.settings.removeTitle", { name: connection.name }),
      message: t("sentry.settings.removeMessage"),
      confirmLabel: t("sentry.settings.remove"),
      destructive: true,
    });
    if (!confirmed) return;
    await request("remove", (api) =>
      api.sentry("sentry.connections.delete.request", { id: connection.id }),
    );
  }, [connection.id, connection.name, request, t]);

  useEffect(() => {
    if (connection.status === "needs_organization" && organizations === null)
      void loadOrganizations();
  }, [connection.status, loadOrganizations, organizations]);

  const accessLabel = t(`sentry.settings.access.${connection.access ?? "unknown"}`, {
    defaultValue: connection.access ?? "",
  });
  const statusLabel = t(`sentry.settings.status.${connection.status}`, {
    defaultValue: connection.status,
  });
  const showSignIn = connection.authMethod === "browser" && browser.available;
  const testID = `sentry-connection-${connection.id}`;

  return (
    <View style={[settingsStyles.row, settingsStyles.rowBorder, styles.connection]} testID={testID}>
      <View style={styles.connectionHeader}>
        <View style={styles.textColumn}>
          <View style={styles.titleLine}>
            <Text style={settingsStyles.rowTitle} numberOfLines={1}>
              {connection.name}
            </Text>
            {connection.isDefault ? (
              <StatusBadge size="xs" label={t("sentry.settings.default")} />
            ) : null}
          </View>
          <Text style={styles.hint} numberOfLines={1}>
            {[connection.url, connection.organization?.name].filter(Boolean).join(" · ")}
          </Text>
          <Text style={styles.hint} numberOfLines={1}>
            {[
              connection.authMethod === "token"
                ? t("sentry.settings.viaToken")
                : t("sentry.settings.viaBrowser"),
              connection.identity,
              connection.orgRole,
            ]
              .filter(Boolean)
              .join(" · ")}
          </Text>
          {connection.lastError && connection.status !== "connected" ? (
            <Text style={settingsStyles.rowError} numberOfLines={2} testID={`${testID}-error`}>
              {connection.lastError}
            </Text>
          ) : null}
        </View>
        <View style={styles.badges}>
          <View testID={`${testID}-access`}>
            <StatusBadge size="xs" label={accessLabel} />
          </View>
          <View testID={`${testID}-status`}>
            <StatusBadge size="xs" label={statusLabel} variant={statusVariant(connection.status)} />
          </View>
        </View>
      </View>
      {organizations ? (
        <Field label={t("sentry.settings.chooseOrganization")}>
          {organizations.length === 0 ? (
            <Text style={styles.hint}>{t("sentry.settings.noOrganizations")}</Text>
          ) : (
            <View style={styles.actions}>
              {organizations.map((organization) => (
                <OrganizationButton
                  key={organization.slug}
                  organization={organization}
                  selected={organization.slug === connection.organization?.slug}
                  onPick={pickOrganization}
                  testID={`${testID}-org-${organization.slug}`}
                />
              ))}
            </View>
          )}
        </Field>
      ) : null}
      <View style={styles.piiRow}>
        <View style={styles.textColumn}>
          <Text style={settingsStyles.rowTitle}>{t("sentry.settings.showPii")}</Text>
          <Text style={styles.hint}>{t("sentry.settings.showPiiHint")}</Text>
        </View>
        <Switch
          value={connection.showPiiToAgents}
          onValueChange={togglePii}
          accessibilityLabel={t("sentry.settings.showPii")}
          testID={`${testID}-pii`}
        />
      </View>
      <View style={styles.actions}>
        {showSignIn ? (
          <Button
            size="sm"
            variant={connection.status === "connected" ? "ghost" : "default"}
            loading={busy === "sign-in"}
            onPress={signIn}
            testID={`${testID}-sign-in`}
          >
            {connection.status === "connected"
              ? t("sentry.settings.signInAgain")
              : t("sentry.settings.signIn")}
          </Button>
        ) : null}
        <Button
          size="sm"
          variant="ghost"
          loading={busy === "check"}
          onPress={check}
          testID={`${testID}-check`}
        >
          {t("sentry.settings.check")}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          loading={busy === "organizations"}
          onPress={loadOrganizations}
          testID={`${testID}-organization`}
        >
          {t("sentry.settings.organization")}
        </Button>
        {connection.isDefault ? null : (
          <Button
            size="sm"
            variant="ghost"
            loading={busy === "default"}
            onPress={makeDefault}
            testID={`${testID}-default`}
          >
            {t("sentry.settings.makeDefault")}
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          loading={busy === "remove"}
          onPress={remove}
          testID={`${testID}-remove`}
        >
          {t("sentry.settings.remove")}
        </Button>
      </View>
      {browser.pending ? (
        <SigningIn userCode={browser.pending.userCode} onCancel={browser.cancel} />
      ) : null}
    </View>
  );
}

function OrganizationButton({
  organization,
  selected,
  onPick,
  testID,
}: {
  organization: SentryOrganizationRef;
  selected: boolean;
  onPick: (slug: string) => void;
  testID: string;
}) {
  const press = useCallback(() => onPick(organization.slug), [onPick, organization.slug]);
  return (
    <Button size="sm" variant={selected ? "default" : "secondary"} onPress={press} testID={testID}>
      {organization.name}
    </Button>
  );
}

function SigningIn({
  userCode,
  onCancel,
}: {
  userCode: string | null;
  onCancel: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const cancel = useCallback(() => void onCancel(), [onCancel]);
  return (
    <View style={styles.signingIn} testID="sentry-signing-in">
      <Text style={styles.hint}>{t("sentry.settings.signingIn")}</Text>
      {userCode ? (
        <Text style={styles.code} testID="sentry-signing-in-code">
          {t("sentry.settings.userCode", { code: userCode })}
        </Text>
      ) : null}
      <Button size="sm" variant="ghost" onPress={cancel} testID="sentry-signing-in-cancel">
        {t("sentry.settings.cancel")}
      </Button>
    </View>
  );
}

/** The guided "Create a Sentry app" step (spec 44.1). */
function OAuthAppStep({
  app,
  clientId,
  clientSecret,
  onClientId,
  onClientSecret,
}: {
  app: SentryOAuthApp;
  clientId: string;
  clientSecret: string;
  onClientId: (value: string) => void;
  onClientSecret: (value: string) => void;
}) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const open = useCallback(() => void openExternalUrl(app.applicationsUrl), [app.applicationsUrl]);
  const copy = useCallback(async () => {
    await Clipboard.setStringAsync(app.redirectUri);
    setCopied(true);
  }, [app.redirectUri]);
  return (
    <View style={styles.appStep} testID="sentry-app-step">
      <Text style={settingsStyles.rowTitle}>{t("sentry.settings.app.title")}</Text>
      <Text style={styles.hint}>{t("sentry.settings.app.steps")}</Text>
      <Button size="sm" variant="secondary" onPress={open} testID="sentry-app-open">
        {t("sentry.settings.app.open")}
      </Button>
      <Field label={t("sentry.settings.app.redirectUri")}>
        <View style={styles.copyRow}>
          <Text style={styles.code} selectable testID="sentry-app-redirect-uri">
            {app.redirectUri}
          </Text>
          <Button size="sm" variant="ghost" onPress={copy} testID="sentry-app-copy">
            {copied ? t("sentry.settings.app.copied") : t("sentry.settings.app.copy")}
          </Button>
        </View>
      </Field>
      <Field label={t("sentry.settings.app.clientId")}>
        <FormTextInput
          value={clientId}
          onChangeText={onClientId}
          size="sm"
          autoCapitalize="none"
          autoCorrect={false}
          testID="sentry-app-client-id"
        />
      </Field>
      <Field
        label={t("sentry.settings.app.clientSecret")}
        hint={t("sentry.settings.app.clientSecretHint")}
      >
        <FormTextInput
          value={clientSecret}
          onChangeText={onClientSecret}
          size="sm"
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          testID="sentry-app-client-secret"
        />
      </Field>
    </View>
  );
}

// oxlint-disable-next-line max-lines-per-function, complexity
function AddConnectionForm({ serverId, onDone }: { serverId: string; onDone: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const client = useHostRuntimeClient(serverId);
  const browser = useBrowserSignIn(serverId);
  const [name, setName] = useState("Sentry");
  const [url, setUrl] = useState("https://sentry.io");
  const [method, setMethod] = useState<Method>(browser.available ? "browser" : "token");
  const [token, setToken] = useState("");
  const [app, setApp] = useState<SentryOAuthApp | null>(null);
  const [changeApp, setChangeApp] = useState(false);
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The API Application of this URL decides whether the guided step shows.
  useEffect(() => {
    if (!client || method !== "browser" || !/^https?:\/\/\S+/u.test(url.trim())) return undefined;
    let cancelled = false;
    const timer = setTimeout(() => {
      void client
        .sentry("sentry.oauth_app.get.request", { url: url.trim() })
        .then((result) => {
          if (!cancelled) setApp(result.app);
          return undefined;
        })
        .catch(() => undefined);
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [client, method, url]);

  const options = useMemo(
    () => [
      {
        value: "browser" as const,
        label: t("sentry.settings.methodBrowser"),
        disabled: !browser.available,
        testID: "sentry-add-method-browser",
      },
      {
        value: "token" as const,
        label: t("sentry.settings.methodToken"),
        testID: "sentry-add-method-token",
      },
    ],
    [browser.available, t],
  );
  const needsApp = method === "browser" && (app === null || !app.configured || changeApp);
  const openChangeApp = useCallback(() => setChangeApp(true), []);

  const submit = useCallback(async () => {
    if (!client) return;
    setBusy(true);
    setError(null);
    try {
      if (needsApp) {
        const savedApp = await client.sentry("sentry.oauth_app.save.request", {
          url: url.trim(),
          clientId: clientId.trim(),
          clientSecret: clientSecret.trim(),
        });
        if (savedApp.error) {
          setError(savedApp.error);
          return;
        }
      }
      const saved = await client.sentry("sentry.connections.save.request", {
        connection: {
          id: "",
          name: name.trim(),
          url: url.trim(),
          authMethod: method,
          ...(method === "token" ? { token: token.trim() } : {}),
        },
      });
      if (saved.error || !saved.connection) {
        setError(saved.error ?? "Sentry did not save the connection");
        return;
      }
      if (method === "token" && saved.connection.status === "unauthorized") {
        // A token Sentry rejects is not kept: show why and let the user paste another.
        await client.sentry("sentry.connections.delete.request", { id: saved.connection.id });
        setError(saved.connection.lastError ?? t("sentry.settings.status.unauthorized"));
        return;
      }
      if (method === "browser") {
        const outcome = await browser.signIn(saved.connection.id);
        if (!outcome.ok && !outcome.cancelled)
          toast.error(t("sentry.settings.signInFailed", { reason: outcome.message }));
        else if (!outcome.ok) toast.error(t("sentry.settings.signInCancelled"));
      }
      onDone();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  }, [
    browser,
    client,
    clientId,
    clientSecret,
    method,
    name,
    needsApp,
    onDone,
    t,
    toast,
    token,
    url,
  ]);

  const canSubmit =
    name.trim() !== "" &&
    url.trim() !== "" &&
    (method === "browser"
      ? browser.available && (!needsApp || clientId.trim() !== "")
      : token.trim() !== "");

  return (
    <View style={styles.form} testID="sentry-add-form">
      <Field label={t("sentry.settings.name")}>
        <FormTextInput value={name} onChangeText={setName} size="sm" testID="sentry-add-name" />
      </Field>
      <Field label={t("sentry.settings.url")}>
        <FormTextInput
          value={url}
          onChangeText={setUrl}
          size="sm"
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          placeholder={t("sentry.settings.urlPlaceholder")}
          testID="sentry-add-url"
        />
      </Field>
      <Field label={t("sentry.settings.method")}>
        <SegmentedControl options={options} value={method} onValueChange={setMethod} size="sm" />
      </Field>
      {method === "token" ? (
        <Field label={t("sentry.settings.token")} hint={t("sentry.settings.tokenHint")}>
          <FormTextInput
            value={token}
            onChangeText={setToken}
            size="sm"
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            testID="sentry-add-token"
          />
        </Field>
      ) : null}
      {method === "browser" && app && needsApp ? (
        <OAuthAppStep
          app={app}
          clientId={clientId}
          clientSecret={clientSecret}
          onClientId={setClientId}
          onClientSecret={setClientSecret}
        />
      ) : null}
      {method === "browser" && app?.configured && !changeApp ? (
        <View style={styles.copyRow}>
          <Text style={styles.hint} testID="sentry-app-configured">
            {t("sentry.settings.app.configured", { clientId: app.clientId ?? "" })}
          </Text>
          <Button size="sm" variant="ghost" onPress={openChangeApp} testID="sentry-app-change">
            {t("sentry.settings.app.change")}
          </Button>
        </View>
      ) : null}
      {!browser.available ? (
        <Text style={styles.hint}>{t("sentry.settings.browserDesktopOnly")}</Text>
      ) : null}
      {error ? (
        <Text style={settingsStyles.rowError} testID="sentry-add-error">
          {error}
        </Text>
      ) : null}
      {browser.pending ? (
        <SigningIn userCode={browser.pending.userCode} onCancel={browser.cancel} />
      ) : null}
      <View style={styles.actions}>
        <Button
          size="sm"
          variant="default"
          disabled={!canSubmit}
          loading={busy}
          onPress={submit}
          testID="sentry-add-submit"
        >
          {t("sentry.settings.connect")}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onPress={onDone}
          disabled={busy}
          testID="sentry-add-cancel"
        >
          {t("sentry.settings.cancel")}
        </Button>
      </View>
    </View>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  textColumn: { flex: 1, minWidth: 0, gap: 2 },
  hint: { fontSize: 13, color: theme.colors.foregroundMuted },
  code: { fontSize: 13, fontFamily: theme.fontFamily.mono, color: theme.colors.foreground },
  connection: { flexDirection: "column", alignItems: "stretch", gap: theme.spacing[2] },
  connectionHeader: { flexDirection: "row", gap: theme.spacing[3], alignItems: "flex-start" },
  titleLine: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2] },
  badges: { flexDirection: "row", gap: theme.spacing[1], flexShrink: 0 },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: theme.spacing[2] },
  piiRow: { flexDirection: "row", alignItems: "center", gap: theme.spacing[3] },
  signingIn: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: theme.spacing[2],
  },
  copyRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: theme.spacing[2] },
  appStep: { gap: theme.spacing[2] },
  form: { flex: 1, gap: theme.spacing[3] },
}));
