import { useCallback, useMemo, useState } from "react";
import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import type { SignozConnection } from "@jagentdesk/protocol/signoz/rpc-schemas";
import {
  Button,
  Field,
  FormTextInput,
  SegmentedControl,
  SettingsSection,
  StatusBadge,
  confirmDialog,
  settingsStyles,
  useHostRuntimeClient,
  useToast,
  type Theme,
} from "../../../packages/app/src/plugins/builtin/host-api";
import { getSignozSignInBridge, runBrowserSignIn } from "./sign-in";
import { useSignozConnections } from "./use-connections";

// Settings → host → SigNoz (spec 43.1): list, add, sign in again, check, default, remove.
// "Sign in with browser" needs the desktop app (ADR-0069 §2); other clients use an API key or
// the connections the desktop made, which the daemon keeps.

type Method = "browser" | "api_key";

function statusVariant(status: string): "success" | "error" | "muted" {
  if (status === "connected") return "success";
  if (status === "checking") return "muted";
  return "error";
}

export function SignozSettingsSection({ serverId }: { serverId: string }) {
  const { t } = useTranslation();
  const state = useSignozConnections(serverId);
  const [adding, setAdding] = useState(false);
  const startAdding = useCallback(() => setAdding(true), []);
  const stopAdding = useCallback(() => setAdding(false), []);
  return (
    <SettingsSection title={t("signoz.settings.title")} testID="signoz-settings">
      <View style={settingsStyles.card}>
        <View style={settingsStyles.row}>
          <Text style={styles.hint}>{t("signoz.settings.description")}</Text>
        </View>
        {state.error ? (
          <View style={[settingsStyles.row, settingsStyles.rowBorder]}>
            <Text style={settingsStyles.rowError}>{state.error}</Text>
          </View>
        ) : null}
        {!state.loading && state.connections.length === 0 ? (
          <View style={[settingsStyles.row, settingsStyles.rowBorder]}>
            <Text style={styles.hint} testID="signoz-settings-empty">
              {t("signoz.settings.empty")}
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
              testID="signoz-settings-add"
            >
              {t("signoz.settings.add")}
            </Button>
          )}
        </View>
      </View>
    </SettingsSection>
  );
}

function ConnectionRow({
  serverId,
  connection,
}: {
  serverId: string;
  connection: SignozConnection;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const client = useHostRuntimeClient(serverId);
  const bridge = getSignozSignInBridge();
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

  const signIn = useCallback(
    () =>
      run("sign-in", async () => {
        if (!client || !bridge) return null;
        const outcome = await runBrowserSignIn(client, bridge, connection);
        if (outcome.ok || outcome.cancelled) return null;
        return t("signoz.settings.signInFailed", { reason: outcome.message });
      }),
    [bridge, client, connection, run, t],
  );
  const check = useCallback(
    () =>
      run("check", async () => {
        const result = await client?.signoz("signoz.connections.check.request", {
          id: connection.id,
        });
        return result?.error ?? null;
      }),
    [client, connection.id, run],
  );
  const makeDefault = useCallback(
    () =>
      run("default", async () => {
        const result = await client?.signoz("signoz.connections.set_default.request", {
          id: connection.id,
        });
        return result?.error ?? null;
      }),
    [client, connection.id, run],
  );
  const remove = useCallback(async () => {
    const confirmed = await confirmDialog({
      title: t("signoz.settings.removeTitle", { name: connection.name }),
      message: t("signoz.settings.removeMessage"),
      confirmLabel: t("signoz.settings.remove"),
      destructive: true,
    });
    if (!confirmed) return;
    await run("remove", async () => {
      const result = await client?.signoz("signoz.connections.delete.request", {
        id: connection.id,
      });
      return result?.error ?? null;
    });
  }, [client, connection.id, connection.name, run, t]);

  const roleLabel = connection.role
    ? t(`signoz.settings.role.${connection.role}`, { defaultValue: connection.role })
    : t("signoz.settings.role.unknown");
  const statusLabel = t(`signoz.settings.status.${connection.status}`, {
    defaultValue: connection.status,
  });
  const showSignIn = connection.authMethod === "browser" && bridge !== null;
  const testID = `signoz-connection-${connection.id}`;

  return (
    <View style={[settingsStyles.row, settingsStyles.rowBorder, styles.connection]} testID={testID}>
      <View style={styles.connectionHeader}>
        <View style={styles.textColumn}>
          <View style={styles.titleLine}>
            <Text style={settingsStyles.rowTitle} numberOfLines={1}>
              {connection.name}
            </Text>
            {connection.isDefault ? (
              <StatusBadge size="xs" label={t("signoz.settings.default")} />
            ) : null}
          </View>
          <Text style={styles.hint} numberOfLines={1}>
            {connection.url}
          </Text>
          <Text style={styles.hint} numberOfLines={1}>
            {[
              connection.authMethod === "api_key"
                ? t("signoz.settings.viaApiKey")
                : t("signoz.settings.viaBrowser"),
              connection.identity,
              connection.version,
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
          <View testID={`${testID}-role`}>
            <StatusBadge size="xs" label={roleLabel} />
          </View>
          <View testID={`${testID}-status`}>
            <StatusBadge size="xs" label={statusLabel} variant={statusVariant(connection.status)} />
          </View>
        </View>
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
            {t("signoz.settings.signInAgain")}
          </Button>
        ) : null}
        <Button
          size="sm"
          variant="ghost"
          loading={busy === "check"}
          onPress={check}
          testID={`${testID}-check`}
        >
          {t("signoz.settings.check")}
        </Button>
        {connection.isDefault ? null : (
          <Button
            size="sm"
            variant="ghost"
            loading={busy === "default"}
            onPress={makeDefault}
            testID={`${testID}-default`}
          >
            {t("signoz.settings.makeDefault")}
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          loading={busy === "remove"}
          onPress={remove}
          testID={`${testID}-remove`}
        >
          {t("signoz.settings.remove")}
        </Button>
      </View>
      {busy === "sign-in" ? (
        <Text style={styles.hint}>{t("signoz.settings.signingIn")}</Text>
      ) : null}
    </View>
  );
}

function AddConnectionForm({ serverId, onDone }: { serverId: string; onDone: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const client = useHostRuntimeClient(serverId);
  const bridge = getSignozSignInBridge();
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [method, setMethod] = useState<Method>(bridge ? "browser" : "api_key");
  const [apiKey, setApiKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const options = useMemo(
    () => [
      {
        value: "browser" as const,
        label: t("signoz.settings.methodBrowser"),
        disabled: !bridge,
        testID: "signoz-add-method-browser",
      },
      {
        value: "api_key" as const,
        label: t("signoz.settings.methodApiKey"),
        testID: "signoz-add-method-api-key",
      },
    ],
    [bridge, t],
  );

  const submit = useCallback(async () => {
    if (!client) return;
    setBusy(true);
    setError(null);
    try {
      const saved = await client.signoz("signoz.connections.save.request", {
        connection: {
          id: "",
          name: name.trim(),
          url: url.trim(),
          authMethod: method,
          ...(method === "api_key" ? { apiKey: apiKey.trim() } : {}),
        },
      });
      if (saved.error || !saved.connection) {
        setError(saved.error ?? "SigNoz did not save the connection");
        return;
      }
      if (method === "browser" && bridge) {
        const outcome = await runBrowserSignIn(client, bridge, saved.connection);
        if (!outcome.ok && !outcome.cancelled) {
          toast.error(t("signoz.settings.signInFailed", { reason: outcome.message }));
        }
      }
      onDone();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  }, [apiKey, bridge, client, method, name, onDone, t, toast, url]);

  const canSubmit =
    name.trim() !== "" &&
    url.trim() !== "" &&
    (method === "browser" ? bridge !== null : apiKey.trim() !== "");

  return (
    <View style={styles.form} testID="signoz-add-form">
      <Field label={t("signoz.settings.name")} testID="signoz-add-name-field">
        <FormTextInput value={name} onChangeText={setName} size="sm" testID="signoz-add-name" />
      </Field>
      <Field label={t("signoz.settings.url")} testID="signoz-add-url-field">
        <FormTextInput
          value={url}
          onChangeText={setUrl}
          size="sm"
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          placeholder={t("signoz.settings.urlPlaceholder")}
          testID="signoz-add-url"
        />
      </Field>
      <Field label={t("signoz.settings.method")}>
        <SegmentedControl options={options} value={method} onValueChange={setMethod} size="sm" />
      </Field>
      {method === "api_key" ? (
        <Field label={t("signoz.settings.apiKey")} hint={t("signoz.settings.apiKeyHint")}>
          <FormTextInput
            value={apiKey}
            onChangeText={setApiKey}
            size="sm"
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            testID="signoz-add-api-key"
          />
        </Field>
      ) : null}
      {!bridge ? <Text style={styles.hint}>{t("signoz.settings.browserDesktopOnly")}</Text> : null}
      {error ? (
        <Text style={settingsStyles.rowError} testID="signoz-add-error">
          {error}
        </Text>
      ) : null}
      {busy && method === "browser" ? (
        <Text style={styles.hint}>{t("signoz.settings.signingIn")}</Text>
      ) : null}
      <View style={styles.actions}>
        <Button
          size="sm"
          variant="default"
          disabled={!canSubmit}
          loading={busy}
          onPress={submit}
          testID="signoz-add-submit"
        >
          {t("signoz.settings.connect")}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onPress={onDone}
          disabled={busy}
          testID="signoz-add-cancel"
        >
          {t("signoz.settings.cancel")}
        </Button>
      </View>
    </View>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  textColumn: { flex: 1, minWidth: 0, gap: 2 },
  hint: { fontSize: 13, color: theme.colors.foregroundMuted },
  connection: { flexDirection: "column", alignItems: "stretch", gap: theme.spacing[2] },
  connectionHeader: { flexDirection: "row", gap: theme.spacing[3], alignItems: "flex-start" },
  titleLine: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2] },
  badges: { flexDirection: "row", gap: theme.spacing[1], flexShrink: 0 },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: theme.spacing[2] },
  form: { flex: 1, gap: theme.spacing[3] },
}));
