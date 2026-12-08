import { useCallback, useMemo, useState, type ReactElement } from "react";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { useRouter, type Href } from "expo-router";
import type { TailscaleHostStatus } from "@jagentdesk/protocol/host-tsnet";
import { SettingsCard, SettingsRow } from "@/components/settings";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { Switch } from "@/components/ui/switch";
import { getIsElectron } from "@/constants/platform";
import { useToast } from "@/contexts/toast-api-context";
import { invokeDesktopCommand } from "@/desktop/electron/invoke";
import { useIsLocalDaemon } from "@/hooks/use-is-local-daemon";
import { useHostFeature } from "@/runtime/host-features";
import {
  useHostMutations,
  useHostRuntimeClient,
  useHostRuntimeIsConnected,
  useHosts,
} from "@/runtime/host-runtime";
import { SettingsSection } from "@/screens/settings/settings-section";
import { useSessionStore } from "@/stores/session-store";
import { settingsStyles } from "@/styles/settings";
import { setTailnetMode } from "@/tailscale";
import { confirmDialog } from "@/utils/confirm-dialog";
import { copyToClipboard } from "@/utils/copy-to-clipboard";
import {
  isTailscaleSwitchOn,
  runTailscaleHostAction,
  runTailscaleSwitch,
  buildTailscaleSectionModel,
  TAILSCALE_ACTION_HINT_KEYS,
  TAILSCALE_ACTION_LABEL_KEYS,
  type TailscaleHostAction,
  type TailscaleInfoRow,
  type TailscaleSectionModel,
} from "./host-tailscale-model";

const ROW_LABEL_KEYS: Record<TailscaleInfoRow["id"], string> = {
  nodeName: "hostTailscale.rows.nodeName",
  magicDnsName: "hostTailscale.rows.magicDnsName",
  tailnetAddress: "hostTailscale.rows.tailnetAddress",
  tailnet: "hostTailscale.rows.tailnet",
  account: "hostTailscale.rows.account",
};

/** Settings → Host → Tailscale (spec 15.12): this host's embedded Tailscale node. */
export function HostTailscalePage({ serverId }: { serverId: string }): ReactElement {
  const { t } = useTranslation();
  const supported = useHostFeature(serverId, "tailscaleHost");
  const connected = useHostRuntimeIsConnected(serverId);
  const status = useSessionStore((state) => state.sessions[serverId]?.serverInfo?.tailscale);
  let body: ReactElement;
  if (!connected) {
    body = <Text style={settingsStyles.rowHint}>{t("hostTailscale.offline")}</Text>;
  } else if (!supported || !status) {
    body = <Text style={settingsStyles.rowHint}>{t("hostTailscale.updateHost")}</Text>;
  } else {
    body = <TailscaleHostSection serverId={serverId} status={status} />;
  }
  return (
    <View>
      <SettingsSection title={t("hostTailscale.title")} testID="host-tailscale-section">
        {body}
      </SettingsSection>
    </View>
  );
}

export function TailscaleHostSection({
  serverId,
  status,
}: {
  serverId: string;
  status: TailscaleHostStatus;
}): ReactElement | null {
  const model = useMemo(() => buildTailscaleSectionModel(status), [status]);
  const runAction = useTailscaleHostActions(serverId);
  if (!model) return null;
  return <TailscaleSectionView model={model} onAction={runAction.run} {...runAction.state} />;
}

interface ActionState {
  pending: TailscaleHostAction | null;
  error: string | null;
}

export function TailscaleSectionView({
  model,
  onAction,
  pending,
  error,
}: {
  model: TailscaleSectionModel;
  onAction: (action: TailscaleHostAction) => void;
} & ActionState): ReactElement {
  const { t } = useTranslation();
  const hint = t(model.hintKey);
  const actionHintKey = model.action ? TAILSCALE_ACTION_HINT_KEYS[model.action] : undefined;
  const actionHint = actionHintKey ? t(actionHintKey) : undefined;
  const { action } = model;
  const pressAction = useCallback(() => {
    if (action) onAction(action);
  }, [action, onAction]);
  const remoteUnavailable = model.showRemoteUnavailable
    ? t("hostTailscale.remoteUnavailable")
    : null;
  const statusHint = useMemo(
    () => (
      <View>
        <Text style={settingsStyles.rowHint} testID="host-tailscale-hint">
          {hint}
        </Text>
        {remoteUnavailable ? (
          <Text style={settingsStyles.rowHint} testID="host-tailscale-remote-unavailable">
            {remoteUnavailable}
          </Text>
        ) : null}
      </View>
    ),
    [hint, remoteUnavailable],
  );
  return (
    <SettingsCard testID="host-tailscale-card">
      <SettingsRow
        label={t("hostTailscale.rows.status")}
        hint={statusHint}
        testID="host-tailscale-status"
      >
        <StatusBadge label={t(model.chipKey)} variant={model.chipVariant} size="sm" />
      </SettingsRow>
      {model.rows.map((row) => (
        <TailscaleInfoRowView key={row.id} row={row} />
      ))}
      {model.action ? (
        <SettingsRow
          label={t(TAILSCALE_ACTION_LABEL_KEYS[model.action])}
          // The Sign in hint repeats the signed-out status hint word for word; show it once.
          hint={actionHint && actionHint !== hint ? actionHint : undefined}
          error={error ?? undefined}
          testID="host-tailscale-action-row"
        >
          <Button
            variant={model.action === "sign_out" ? "destructive" : "outline"}
            size="sm"
            onPress={pressAction}
            loading={pending === model.action}
            disabled={pending !== null}
            testID={`host-tailscale-action-${model.action}`}
          >
            {t(TAILSCALE_ACTION_LABEL_KEYS[model.action])}
          </Button>
        </SettingsRow>
      ) : null}
    </SettingsCard>
  );
}

function TailscaleInfoRowView({ row }: { row: TailscaleInfoRow }): ReactElement {
  const { t } = useTranslation();
  const toast = useToast();
  const copy = useCallback(() => {
    void copyToClipboard(row.value)
      .then(() => toast.copied())
      .catch(() => toast.error(t("common.errors.error", { defaultValue: "Error" })));
  }, [row.value, t, toast]);
  const value = row.magicDnsOff ? t("hostTailscale.rows.magicDnsOff") : row.value;
  return (
    <SettingsRow
      label={t(ROW_LABEL_KEYS[row.id])}
      hint={row.id === "nodeName" ? t("hostTailscale.rows.nodeNameHint") : undefined}
      testID={`host-tailscale-row-${row.id}`}
    >
      <View style={ROW_VALUE_STYLE}>
        <Text style={settingsStyles.rowHint} numberOfLines={1} selectable>
          {value}
        </Text>
        {row.copyable ? (
          <Button variant="outline" size="sm" onPress={copy}>
            {t("hostTailscale.actions.copy")}
          </Button>
        ) : null}
      </View>
    </SettingsRow>
  );
}

const ROW_VALUE_STYLE = {
  flexDirection: "row",
  alignItems: "center",
  gap: 8,
  flexShrink: 1,
} as const;

function describeActionError(error: unknown, t: (key: string) => string): string {
  if (rpcErrorCode(error) === "local_channel_required") {
    return t("hostTailscale.errors.localChannelRequired");
  }
  return error instanceof Error ? error.message : String(error);
}

function rpcErrorCode(error: unknown): string | null {
  return error && typeof error === "object" && "code" in error && typeof error.code === "string"
    ? error.code
    : null;
}

function useTailscaleHostActions(serverId: string): {
  run: (action: TailscaleHostAction) => void;
  state: ActionState;
} {
  const { t } = useTranslation();
  const router = useRouter();
  const client = useHostRuntimeClient(serverId);
  const isLocalDesktopHost = useIsLocalDaemon(serverId) && getIsElectron();
  const hostLabel = useHosts().find((host) => host.serverId === serverId)?.label ?? serverId;
  const [state, setState] = useState<ActionState>({ pending: null, error: null });

  const run = useCallback(
    (action: TailscaleHostAction) => {
      if (!client) return;
      setState({ pending: action, error: null });
      runTailscaleHostAction(action, {
        client,
        isLocalDesktopHost,
        hostLabel,
        t: (key, options) => t(key, options),
        confirm: confirmDialog,
        openSignInScreen: () =>
          router.push(
            `/tailscale-login?returnTo=host-tailscale&serverId=${encodeURIComponent(serverId)}` as Href,
          ),
        setTailnetMode,
        clearDesktopAuthKey: async () => {
          await invokeDesktopCommand("patch_desktop_settings", { tailscale: { authKey: null } });
        },
      })
        .then(() => setState({ pending: null, error: null }))
        .catch((error: unknown) => {
          setState({ pending: null, error: describeActionError(error, t) });
        });
    },
    [client, hostLabel, isLocalDesktopHost, router, serverId, t],
  );

  return { run, state };
}

/**
 * The host page's "Enable Tailscale" switch, under "Enable relay" in Connections (spec 15.12,
 * 2026-12-07). Off stops the host's node and keeps its login; on starts it. Hidden for a daemon
 * without `features.tailscaleSwitch`. Only the host's own app may flip it; others see the
 * host's answer under the row.
 */
export function EnableTailscaleRow({
  serverId,
  showBorder,
}: {
  serverId: string;
  showBorder: boolean;
}): ReactElement | null {
  const { t } = useTranslation();
  const router = useRouter();
  const supported = useHostFeature(serverId, "tailscaleSwitch");
  const status = useSessionStore((state) => state.sessions[serverId]?.serverInfo?.tailscale);
  const client = useHostRuntimeClient(serverId);
  const isLocalDesktopHost = useIsLocalDaemon(serverId) && getIsElectron();
  const { allowRemovedTailnetConnections } = useHostMutations();
  const [pending, setPending] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleValueChange = useCallback(
    (enabled: boolean) => {
      if (!client || !status) return;
      setPending(enabled);
      setError(null);
      runTailscaleSwitch(enabled, {
        client,
        status,
        isLocalDesktopHost,
        openSignInScreen: () =>
          router.push(
            `/tailscale-login?returnTo=host-tailscale&serverId=${encodeURIComponent(serverId)}` as Href,
          ),
        setTailnetMode,
        allowTailnetConnections: () => allowRemovedTailnetConnections(serverId),
      })
        .then(() => setPending(null))
        .catch((caught: unknown) => {
          setPending(null);
          setError(describeActionError(caught, t));
        });
    },
    [allowRemovedTailnetConnections, client, isLocalDesktopHost, router, serverId, status, t],
  );
  const rowStyle = useMemo(
    () => [settingsStyles.row, showBorder && settingsStyles.rowBorder],
    [showBorder],
  );

  if (!supported || !status) return null;
  return (
    <View style={rowStyle} testID="host-page-enable-tailscale-row">
      <View style={settingsStyles.rowContent}>
        <Text style={settingsStyles.rowTitle}>{t("hostTailscale.switch.label")}</Text>
        {error ? (
          <Text style={settingsStyles.rowError} testID="host-page-enable-tailscale-error">
            {error}
          </Text>
        ) : null}
      </View>
      <Switch
        value={pending ?? isTailscaleSwitchOn(status)}
        disabled={pending !== null}
        accessibilityLabel={t("hostTailscale.switch.label")}
        onValueChange={handleValueChange}
        testID="host-page-enable-tailscale-switch"
      />
    </View>
  );
}
