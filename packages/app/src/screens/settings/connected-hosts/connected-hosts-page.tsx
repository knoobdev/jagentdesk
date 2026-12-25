import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
} from "react";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native-unistyles";
import type { DaemonClient } from "@jagentdesk/client/internal/daemon-client";
import type { HostDirectory, HostSummary } from "@jagentdesk/protocol/hosts";
import { SettingsAddRow, SettingsCard, SettingsRow } from "@/components/settings";
import { Button } from "@/components/ui/button";
import { Field, FormTextInput } from "@/components/ui/form-field";
import { StatusBadge } from "@/components/ui/status-badge";
import { Switch } from "@/components/ui/switch";
import { useSasKeyboard } from "@/pairing/use-sas-keyboard";
import { useHostFeature } from "@/runtime/host-features";
import {
  getHostRuntimeStore,
  useHostRuntimeClient,
  useHostRuntimeIsConnected,
  useHostRuntimeSnapshot,
  useHosts,
} from "@/runtime/host-runtime";
import { SettingsSection } from "@/screens/settings/settings-section";
import { settingsStyles } from "@/styles/settings";
import type { HostProfile } from "@/types/host-connection";
import { confirmDialog } from "@/utils/confirm-dialog";
import { formatTimeAgo } from "@/utils/time";
import { linkHost } from "./link-host";
import {
  HOST_STATUS_CHIPS,
  describeAddHostError,
  describeLinkResult,
  hostRowDetail,
  hostRowTitle,
  linkableHosts,
} from "./model";
import { isAccessDenied, rpcErrorMessage } from "./rpc-error";

const LABEL_MAX = 256;
const LINK_MAX = 16384;

/**
 * Settings → Host → Connected hosts (spec 15.22, ADR-0095): the registrations daemon A keeps in
 * its `hosts.json`, managed over `hosts.*` RPCs. Without `daemon.manage` on A the page shows one
 * hint and no controls, and sends no mutation.
 */
export function HostConnectedHostsPage({ serverId }: { serverId: string }): ReactElement {
  const { t } = useTranslation();
  const connected = useHostRuntimeIsConnected(serverId);
  const supported = useHostFeature(serverId, "connectedHosts");
  const client = useHostRuntimeClient(serverId);
  let body: ReactElement;
  if (!connected || !client) body = <Hint text={t("connectedHosts.offline")} />;
  else if (!supported) body = <Hint text={t("connectedHosts.updateHost")} />;
  else body = <ConnectedHostsManager key={serverId} serverId={serverId} client={client} />;
  return <View testID="connected-hosts-page">{body}</View>;
}

function Hint({ text, testID }: { text: string; testID?: string }): ReactElement {
  return (
    <Text style={settingsStyles.rowHint} testID={testID}>
      {text}
    </Text>
  );
}

type DirectoryState =
  | { status: "loading" }
  | { status: "ready"; directory: HostDirectory }
  | { status: "failed"; message: string };

type Screen =
  | { kind: "list" }
  | { kind: "add" }
  | { kind: "compare"; transactionId: string; code: string; expiresAt: number };

function useHostDirectory(client: DaemonClient): {
  state: DirectoryState;
  forbidden: boolean;
  setForbidden: () => void;
  applyHost: (host: HostSummary) => void;
  dropHost: (registrationId: string) => void;
} {
  const [state, setState] = useState<DirectoryState>({ status: "loading" });
  const [forbidden, setForbiddenState] = useState(false);
  useEffect(() => {
    let active = true;
    let observation: ReturnType<DaemonClient["observeHosts"]>;
    try {
      observation = client.observeHosts();
    } catch (error) {
      setState({ status: "failed", message: rpcErrorMessage(error) });
      return;
    }
    const apply = (directory: HostDirectory) => {
      if (active) setState({ status: "ready", directory });
    };
    const unsubscribe = observation.subscribe({
      snapshot: apply,
      update: (message) => {
        if (message.type === "hosts.changed") apply(message.payload.directory);
      },
    });
    observation.ready.then(apply).catch((error: unknown) => {
      if (!active) return;
      if (isAccessDenied(error)) setForbiddenState(true);
      else setState({ status: "failed", message: rpcErrorMessage(error) });
    });
    return () => {
      active = false;
      unsubscribe();
      void observation.release().catch(() => undefined);
    };
  }, [client]);
  const setForbidden = useCallback(() => setForbiddenState(true), []);
  // A mutation's answer shows at once; the next `hosts.changed` replaces it with the daemon's.
  const applyHost = useCallback((host: HostSummary) => {
    setState((current) => {
      if (current.status !== "ready") return current;
      const hosts = current.directory.hosts.some((h) => h.registrationId === host.registrationId)
        ? current.directory.hosts.map((h) => (h.registrationId === host.registrationId ? host : h))
        : [...current.directory.hosts, host];
      return { status: "ready", directory: { ...current.directory, hosts } };
    });
  }, []);
  const dropHost = useCallback((registrationId: string) => {
    setState((current) => {
      if (current.status !== "ready") return current;
      const hosts = current.directory.hosts.filter((h) => h.registrationId !== registrationId);
      return { status: "ready", directory: { ...current.directory, hosts } };
    });
  }, []);
  return { state, forbidden, setForbidden, applyHost, dropHost };
}

function ConnectedHostsManager({
  serverId,
  client,
}: {
  serverId: string;
  client: DaemonClient;
}): ReactElement {
  const { t } = useTranslation();
  const { state, forbidden, setForbidden, applyHost, dropHost } = useHostDirectory(client);
  const [screen, setScreen] = useState<Screen>({ kind: "list" });
  const profiles = useHosts();
  const managerLabel =
    profiles.find((profile) => profile.serverId === serverId)?.label ??
    (state.status === "ready" ? state.directory.self.label : serverId);

  const onMutationError = useCallback(
    (error: unknown): string | null => {
      if (isAccessDenied(error)) {
        setForbidden();
        return null;
      }
      return rpcErrorMessage(error);
    },
    [setForbidden],
  );
  const openAdd = useCallback(() => setScreen({ kind: "add" }), []);
  const backToList = useCallback(() => setScreen({ kind: "list" }), []);

  if (forbidden)
    return (
      <SettingsSection title={t("connectedHosts.title")}>
        <Hint text={t("connectedHosts.noPermission")} testID="connected-hosts-no-permission" />
      </SettingsSection>
    );
  if (screen.kind !== "list")
    return (
      <AddHostFlow
        client={client}
        screen={screen}
        setScreen={setScreen}
        onForbidden={setForbidden}
        onAdded={applyHost}
        onDone={backToList}
      />
    );
  if (state.status === "loading")
    return (
      <SettingsSection title={t("connectedHosts.title")}>
        <Hint text={t("connectedHosts.loading")} />
      </SettingsSection>
    );
  if (state.status === "failed")
    return (
      <SettingsSection title={t("connectedHosts.title")}>
        <Text style={settingsStyles.rowError}>{state.message}</Text>
      </SettingsSection>
    );
  const { directory } = state;
  return (
    <View>
      <SettingsSection title={t("connectedHosts.title")} testID="connected-hosts-list">
        {directory.hosts.length === 0 ? (
          <View style={settingsStyles.card} testID="connected-hosts-empty">
            <View style={styles.message}>
              <Text style={styles.emptyTitle}>{t("connectedHosts.empty.title")}</Text>
              <Text style={styles.messageText}>{t("connectedHosts.empty.body")}</Text>
              <View style={styles.emptyAction}>
                <Button
                  variant="default"
                  size="sm"
                  onPress={openAdd}
                  testID="connected-hosts-add-empty"
                >
                  {t("connectedHosts.actions.addHost")}
                </Button>
              </View>
            </View>
          </View>
        ) : (
          <>
            {directory.hosts.map((host) => (
              <RegisteredHostCard
                key={host.registrationId}
                client={client}
                host={host}
                onUpdated={applyHost}
                onRemoved={dropHost}
                onError={onMutationError}
              />
            ))}
            <SettingsCard>
              <SettingsAddRow
                label={t("connectedHosts.actions.addHost")}
                onPress={openAdd}
                testID="connected-hosts-add"
              />
            </SettingsCard>
          </>
        )}
      </SettingsSection>
      <HostsInThisApp
        serverId={serverId}
        managerLabel={managerLabel}
        client={client}
        directory={directory}
        profiles={profiles}
      />
    </View>
  );
}

function RegisteredHostCard({
  client,
  host,
  onUpdated,
  onRemoved,
  onError,
}: {
  client: DaemonClient;
  host: HostSummary;
  onUpdated: (host: HostSummary) => void;
  onRemoved: (registrationId: string) => void;
  onError: (error: unknown) => string | null;
}): ReactElement {
  const { t } = useTranslation();
  const title = hostRowTitle(host);
  const chip = HOST_STATUS_CHIPS[host.status];
  const detail = hostRowDetail(host);
  const [pendingEnabled, setPendingEnabled] = useState<boolean | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  // `FormTextInput` is uncontrolled on web: it shows `initialValue` and reports edits.
  const [renameStart, setRenameStart] = useState("");
  const [busy, setBusy] = useState(false);
  const id = host.registrationId;

  const toggle = useCallback(
    (enabled: boolean) => {
      setPendingEnabled(enabled);
      setActionError(null);
      client
        .updateHost(id, { enabled })
        .then(onUpdated)
        .catch((error: unknown) => setActionError(onError(error)))
        .finally(() => setPendingEnabled(null));
    },
    [client, id, onError, onUpdated],
  );
  const startRename = useCallback(() => {
    setActionError(null);
    setRenameStart(host.label ?? "");
    setRenaming(host.label ?? "");
  }, [host.label]);
  const cancelRename = useCallback(() => setRenaming(null), []);
  const saveRename = useCallback(() => {
    if (renaming === null) return;
    const label = renaming.trim();
    setBusy(true);
    setActionError(null);
    client
      .updateHost(id, { label: label ? label : null })
      .then((updated) => {
        onUpdated(updated);
        setRenaming(null);
        return undefined;
      })
      .catch((error: unknown) => setActionError(onError(error)))
      .finally(() => setBusy(false));
  }, [client, id, onError, onUpdated, renaming]);
  const remove = useCallback(async () => {
    const confirmed = await confirmDialog({
      title: t("connectedHosts.removeDialog.title", { label: title }),
      message: t("connectedHosts.removeDialog.message", { label: title }),
      confirmLabel: t("connectedHosts.actions.remove"),
      cancelLabel: t("connectedHosts.actions.cancel"),
      destructive: true,
    });
    if (!confirmed) return;
    setBusy(true);
    setActionError(null);
    try {
      await client.removeHost(id);
      onRemoved(id);
    } catch (error) {
      setActionError(onError(error));
      setBusy(false);
    }
  }, [client, id, onError, onRemoved, t, title]);
  const pressRemove = useCallback(() => {
    void remove();
  }, [remove]);

  const lastOnlineAt = host.lastOnlineAt;
  const errorMessage = host.status === "error" ? (host.error?.message ?? null) : null;
  const statusHint = useMemo(
    () => (
      <View>
        {detail ? (
          <Text
            style={settingsStyles.rowHint}
            numberOfLines={2}
            testID={`connected-host-detail-${id}`}
          >
            {detail}
          </Text>
        ) : null}
        {lastOnlineAt ? (
          <Text style={settingsStyles.rowHint}>
            {t("connectedHosts.lastOnline", { time: formatTimeAgo(new Date(lastOnlineAt)) })}
          </Text>
        ) : null}
        {errorMessage ? (
          <Text style={settingsStyles.rowError} testID={`connected-host-error-${id}`}>
            {errorMessage}
          </Text>
        ) : null}
      </View>
    ),
    [detail, errorMessage, id, lastOnlineAt, t],
  );
  const chipLabel = t(chip.labelKey);
  const badge = useMemo(
    () => <StatusBadge label={chipLabel} variant={chip.variant} size="sm" />,
    [chip.variant, chipLabel],
  );
  return (
    <SettingsCard testID={`connected-host-${id}`}>
      <SettingsRow
        label={title}
        hint={statusHint}
        labelAccessory={badge}
        testID={`connected-host-status-${id}`}
      />
      <SettingsRow
        label={t("connectedHosts.actions.enabled")}
        hint={t("connectedHosts.actions.enabledHint")}
      >
        <Switch
          value={pendingEnabled ?? host.enabled}
          disabled={pendingEnabled !== null}
          onValueChange={toggle}
          accessibilityLabel={t("connectedHosts.actions.enabled")}
          testID={`connected-host-enabled-${id}`}
        />
      </SettingsRow>
      {renaming !== null ? (
        <View style={[settingsStyles.row, styles.renameRow]}>
          <View style={styles.renameInput}>
            <FormTextInput
              initialValue={renameStart}
              onChangeText={setRenaming}
              maxLength={LABEL_MAX}
              autoFocus
              editable={!busy}
              onSubmitEditing={saveRename}
              accessibilityLabel={t("connectedHosts.actions.rename")}
              testID={`connected-host-rename-input-${id}`}
            />
          </View>
          <View style={styles.actions}>
            <Button variant="outline" size="sm" onPress={cancelRename} disabled={busy}>
              {t("connectedHosts.actions.cancel")}
            </Button>
            <Button
              variant="default"
              size="sm"
              onPress={saveRename}
              loading={busy}
              testID={`connected-host-rename-save-${id}`}
            >
              {t("connectedHosts.actions.save")}
            </Button>
          </View>
        </View>
      ) : (
        <View style={[settingsStyles.row, styles.actionsRow]}>
          <View style={styles.actions}>
            <Button
              variant="outline"
              size="sm"
              onPress={startRename}
              disabled={busy}
              testID={`connected-host-rename-${id}`}
            >
              {t("connectedHosts.actions.rename")}
            </Button>
            <Button
              variant="destructive"
              size="sm"
              onPress={pressRemove}
              disabled={busy}
              testID={`connected-host-remove-${id}`}
            >
              {t("connectedHosts.actions.remove")}
            </Button>
          </View>
        </View>
      )}
      {actionError ? (
        <View style={[settingsStyles.row, styles.errorRow]}>
          <Text accessibilityRole="alert" style={settingsStyles.rowError}>
            {actionError}
          </Text>
        </View>
      ) : null}
    </SettingsCard>
  );
}

/** Spec 15.22.2: the Add host form and, once A answered, the code comparison. */
function AddHostFlow({
  client,
  screen,
  setScreen,
  onForbidden,
  onAdded,
  onDone,
}: {
  client: DaemonClient;
  screen: Exclude<Screen, { kind: "list" }>;
  setScreen: (screen: Screen) => void;
  onForbidden: () => void;
  onAdded: (host: HostSummary) => void;
  onDone: () => void;
}): ReactElement {
  const { t } = useTranslation();
  const [link, setLink] = useState("");
  const [label, setLabel] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const comparing = screen.kind === "compare" ? screen : null;
  const setSasScope = useSasKeyboard(comparing !== null);
  // The open transaction on A; leaving the page cancels it.
  const transactionRef = useRef<string | null>(null);
  const comparingTransactionId = comparing?.transactionId ?? null;
  // Before paint: Cancel can be pressed as soon as the code shows.
  useLayoutEffect(() => {
    transactionRef.current = comparingTransactionId;
  }, [comparingTransactionId]);
  useEffect(
    () => () => {
      const transactionId = transactionRef.current;
      if (transactionId)
        void client.confirmHostPairing(transactionId, false).catch(() => undefined);
    },
    [client],
  );

  const fail = useCallback(
    (caught: unknown) => {
      const failure = describeAddHostError(caught, t);
      if (failure.kind === "forbidden") {
        transactionRef.current = null;
        onForbidden();
        return;
      }
      if (failure.kind === "expired") {
        transactionRef.current = null;
        setScreen({ kind: "add" });
        setError(t("connectedHosts.errors.pairingExpired"));
        return;
      }
      setError(failure.message);
    },
    [onForbidden, setScreen, t],
  );
  const begin = useCallback(() => {
    const connection = link.trim();
    if (!connection) return;
    setPending(true);
    setError(null);
    const trimmedLabel = label.trim();
    client
      .beginHostPairing({ connection, ...(trimmedLabel ? { label: trimmedLabel } : {}) })
      .then((result) => {
        setScreen({
          kind: "compare",
          transactionId: result.transactionId,
          code: result.code,
          expiresAt: result.expiresAt,
        });
        return undefined;
      })
      .catch(fail)
      .finally(() => setPending(false));
  }, [client, fail, label, link, setScreen]);

  const cancelCompare = useCallback(() => {
    const transactionId = transactionRef.current;
    transactionRef.current = null;
    // A refused transaction answers `host_error`: that is the cancellation, not an error.
    if (transactionId) void client.confirmHostPairing(transactionId, false).catch(() => undefined);
    setScreen({ kind: "add" });
  }, [client, setScreen]);
  const confirmCodes = useCallback(() => {
    const transactionId = transactionRef.current;
    if (!transactionId) return;
    setPending(true);
    setError(null);
    client
      .confirmHostPairing(transactionId, true)
      .then((host) => {
        transactionRef.current = null;
        onAdded(host);
        onDone();
        return undefined;
      })
      .catch((caught: unknown) => {
        transactionRef.current = null;
        const failure = describeAddHostError(caught, t);
        if (failure.kind === "forbidden") return onForbidden();
        setScreen({ kind: "add" });
        setError(
          failure.kind === "expired" ? t("connectedHosts.errors.pairingExpired") : failure.message,
        );
      })
      .finally(() => setPending(false));
  }, [client, onAdded, onDone, onForbidden, setScreen, t]);

  // Past `expiresAt` the transaction is gone: cancel it and go back to the form.
  const expiresAt = comparing?.expiresAt ?? null;
  useEffect(() => {
    if (expiresAt === null) return;
    const timer = setTimeout(
      () => {
        const transactionId = transactionRef.current;
        transactionRef.current = null;
        if (transactionId)
          void client.confirmHostPairing(transactionId, false).catch(() => undefined);
        setScreen({ kind: "add" });
        setError(t("connectedHosts.errors.pairingExpired"));
      },
      Math.max(0, expiresAt - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [client, expiresAt, setScreen, t]);

  if (comparing) {
    const shownOn = label.trim();
    return (
      <View ref={setSasScope}>
        <SettingsSection
          title={t("connectedHosts.actions.addHost")}
          testID="connected-hosts-compare"
        >
          <View style={[settingsStyles.card, styles.compare]}>
            <Text style={styles.code} testID="connected-hosts-code">
              {comparing.code.slice(0, 3)} {comparing.code.slice(3)}
            </Text>
            <Text style={styles.messageText}>
              {shownOn
                ? t("connectedHosts.compare.hint", { label: shownOn })
                : t("connectedHosts.compare.hintNoLabel")}
            </Text>
            <View style={styles.actions}>
              <Button variant="outline" size="sm" onPress={cancelCompare} disabled={pending}>
                {t("connectedHosts.actions.cancel")}
              </Button>
              <Button
                variant="default"
                size="sm"
                onPress={confirmCodes}
                loading={pending}
                testID="connected-hosts-codes-match"
              >
                {t("connectedHosts.compare.codesMatch")}
              </Button>
            </View>
          </View>
        </SettingsSection>
      </View>
    );
  }
  return (
    <SettingsSection title={t("connectedHosts.actions.addHost")} testID="connected-hosts-add-form">
      <Text style={styles.messageText}>{t("connectedHosts.actions.addHostHint")}</Text>
      <View style={[settingsStyles.card, styles.form]}>
        <Field label={t("connectedHosts.add.pairingLink")} error={error}>
          <FormTextInput
            initialValue={link}
            onChangeText={setLink}
            maxLength={LINK_MAX}
            autoCapitalize="none"
            autoCorrect={false}
            editable={!pending}
            invalid={error !== null}
            accessibilityLabel={t("connectedHosts.add.pairingLink")}
            testID="connected-hosts-link-input"
          />
        </Field>
        <Field label={t("connectedHosts.add.label")} hint={t("connectedHosts.add.labelHint")}>
          <FormTextInput
            initialValue={label}
            onChangeText={setLabel}
            maxLength={LABEL_MAX}
            editable={!pending}
            accessibilityLabel={t("connectedHosts.add.label")}
            testID="connected-hosts-label-input"
          />
        </Field>
        <View style={styles.actions}>
          <Button variant="outline" size="sm" onPress={onDone} disabled={pending}>
            {t("connectedHosts.actions.cancel")}
          </Button>
          <Button
            variant="default"
            size="sm"
            onPress={begin}
            loading={pending}
            disabled={link.trim().length === 0}
            testID="connected-hosts-continue"
          >
            {t("connectedHosts.add.continue")}
          </Button>
        </View>
      </View>
    </SettingsSection>
  );
}

/** Spec 15.22.3: hosts this app reaches directly, each with a one-tap Link. */
function HostsInThisApp({
  serverId,
  managerLabel,
  client,
  directory,
  profiles,
}: {
  serverId: string;
  managerLabel: string;
  client: DaemonClient;
  directory: HostDirectory;
  profiles: HostProfile[];
}): ReactElement | null {
  const { t } = useTranslation();
  const candidates = useMemo(
    () => linkableHosts({ profiles, managerServerId: serverId, directory }),
    [directory, profiles, serverId],
  );
  const [linking, setLinking] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const abortRef = useRef<AbortController | null>(null);
  // Leaving the page mid-way cancels both attempts (spec 15.22.3).
  useEffect(() => () => abortRef.current?.abort(), []);

  const link = useCallback(
    async (profile: HostProfile) => {
      const hostB = profile.label;
      const names = { hostA: managerLabel, hostB };
      const confirmed = await confirmDialog({
        title: t("connectedHosts.link.dialogTitle", names),
        message: t("connectedHosts.link.dialogMessage", names),
        confirmLabel: t("connectedHosts.link.button"),
        cancelLabel: t("connectedHosts.actions.cancel"),
      });
      if (!confirmed) return;
      // B must be on a direct connection now: a routed client would open the attempt through A.
      const snapshot = getHostRuntimeStore().getSnapshot(profile.serverId);
      const target = snapshot?.client;
      if (!target?.isConnected || snapshot?.activeConnection?.type === "routed") {
        setErrors((current) => ({
          ...current,
          [profile.serverId]: t("connectedHosts.link.offline"),
        }));
        return;
      }
      const controller = new AbortController();
      abortRef.current = controller;
      setLinking(profile.serverId);
      setErrors(({ [profile.serverId]: _dropped, ...rest }) => rest);
      const result = await linkHost({
        manager: client,
        target,
        label: hostB,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      abortRef.current = null;
      setLinking(null);
      const message = describeLinkResult(result, names, t);
      if (message) setErrors((current) => ({ ...current, [profile.serverId]: message }));
    },
    [client, managerLabel, t],
  );

  if (candidates.length === 0) return null;
  return (
    <SettingsSection title={t("connectedHosts.link.groupTitle")} testID="connected-hosts-in-app">
      <SettingsCard>
        {candidates.map((profile) => (
          <LinkableHostRow
            key={profile.serverId}
            profile={profile}
            linking={linking === profile.serverId}
            busy={linking !== null}
            error={errors[profile.serverId] ?? null}
            onLink={link}
          />
        ))}
      </SettingsCard>
    </SettingsSection>
  );
}

function LinkableHostRow({
  profile,
  linking,
  busy,
  error,
  onLink,
}: {
  profile: HostProfile;
  linking: boolean;
  busy: boolean;
  error: string | null;
  onLink: (profile: HostProfile) => Promise<void>;
}): ReactElement {
  const { t } = useTranslation();
  const snapshot = useHostRuntimeSnapshot(profile.serverId);
  const reachable =
    snapshot?.connectionStatus === "online" &&
    snapshot.activeConnection !== null &&
    snapshot.activeConnection.type !== "routed";
  const press = useCallback(() => {
    void onLink(profile);
  }, [onLink, profile]);
  let hint: string | undefined;
  if (linking) hint = t("connectedHosts.link.linking");
  else if (!reachable) hint = t("connectedHosts.link.offline");
  return (
    <SettingsRow
      label={profile.label}
      hint={hint}
      error={error ?? undefined}
      testID={`connected-hosts-in-app-${profile.serverId}`}
    >
      <Button
        variant="outline"
        size="sm"
        onPress={press}
        disabled={!reachable || busy}
        loading={linking}
        testID={`connected-hosts-link-${profile.serverId}`}
      >
        {t("connectedHosts.link.button")}
      </Button>
    </SettingsRow>
  );
}

const styles = StyleSheet.create((theme) => ({
  // Messages sit inside the card, 16 px off every edge (spec 38 §4.4c).
  message: { padding: theme.spacing[4], gap: theme.spacing[1] },
  emptyTitle: {
    fontSize: theme.fontSize.sm,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foreground,
  },
  messageText: { fontSize: theme.fontSize.sm, color: theme.colors.foregroundMuted },
  emptyAction: { flexDirection: "row", marginTop: theme.spacing[2] },
  actionsRow: { justifyContent: "flex-end" },
  actions: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "flex-end",
    gap: theme.spacing[2],
  },
  renameRow: { gap: theme.spacing[2], flexWrap: "wrap" },
  renameInput: { flexGrow: 1, flexShrink: 1, flexBasis: 180, minWidth: 0 },
  errorRow: { paddingTop: 0 },
  form: { padding: theme.spacing[4], gap: theme.spacing[4] },
  compare: { padding: theme.spacing[4], gap: theme.spacing[3], alignItems: "center" },
  code: {
    fontSize: theme.fontSize["3xl"],
    letterSpacing: theme.spacing[1],
    fontFamily: theme.fontFamily.mono,
    color: theme.colors.foreground,
    textAlign: "center",
  },
}));
