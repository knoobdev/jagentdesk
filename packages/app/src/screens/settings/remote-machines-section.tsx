import { useCallback, useEffect, useState, type ReactElement } from "react";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native-unistyles";
import type { DaemonClient } from "@jagentdesk/client/internal/daemon-client";
import type { RemoteApprovalsState } from "@jagentdesk/protocol/remote-approvals";
import { SettingsCard, SettingsRow } from "@/components/settings";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useHostFeature } from "@/runtime/host-features";
import { useHostRuntimeClient, useHostRuntimeIsConnected } from "@/runtime/host-runtime";
import { SettingsSection } from "@/screens/settings/settings-section";
import { useSessionStore } from "@/stores/session-store";
import { settingsStyles } from "@/styles/settings";
import { confirmDialog } from "@/utils/confirm-dialog";
import { isAccessDenied, rpcErrorMessage } from "./connected-hosts/rpc-error";
import { canManageRemoteApprovals, remoteRuleRow } from "./remote-machines-model";

/**
 * Settings → Host → Agents → "Remote machines" (spec 15.13, ADR-0096): the bypass switch and the
 * standing approvals this host keeps. Hidden on hosts without `features.remoteApprovals`.
 */
export function RemoteMachinesSection({ serverId }: { serverId: string }): ReactElement | null {
  const { t } = useTranslation();
  const supported = useHostFeature(serverId, "remoteApprovals");
  const connected = useHostRuntimeIsConnected(serverId);
  const client = useHostRuntimeClient(serverId);
  const permissions = useSessionStore((state) => state.sessions[serverId]?.serverInfo?.permissions);
  if (!supported || !connected || !client) return null;
  return (
    <SettingsSection title={t("remoteApprovals.title")}>
      {canManageRemoteApprovals(permissions) ? (
        <RemoteMachinesManager key={serverId} client={client} />
      ) : (
        <NoPermission />
      )}
    </SettingsSection>
  );
}

function NoPermission(): ReactElement {
  const { t } = useTranslation();
  return (
    <Text style={settingsStyles.rowHint} testID="remote-machines-no-permission">
      {t("remoteApprovals.noPermission")}
    </Text>
  );
}

type LoadState =
  | { status: "loading" }
  | { status: "ready"; state: RemoteApprovalsState }
  | { status: "forbidden" }
  | { status: "failed"; message: string };

function useRemoteApprovals(client: DaemonClient): LoadState {
  const [load, setLoad] = useState<LoadState>({ status: "loading" });
  useEffect(() => {
    let active = true;
    let observation: ReturnType<DaemonClient["observeRemoteApprovals"]>;
    try {
      observation = client.observeRemoteApprovals();
    } catch (error) {
      setLoad({ status: "failed", message: rpcErrorMessage(error) });
      return;
    }
    const apply = (state: RemoteApprovalsState) => {
      if (active) setLoad({ status: "ready", state: { bypass: state.bypass, rules: state.rules } });
    };
    const unsubscribe = observation.subscribe({
      snapshot: apply,
      update: (message) => {
        if (message.type === "remote.approvals.changed") apply(message.payload);
      },
    });
    observation.ready.then(apply).catch((error: unknown) => {
      if (!active) return;
      if (isAccessDenied(error)) setLoad({ status: "forbidden" });
      else setLoad({ status: "failed", message: rpcErrorMessage(error) });
    });
    return () => {
      active = false;
      unsubscribe();
      void observation.release().catch(() => undefined);
    };
  }, [client]);
  return load;
}

function RemoteMachinesManager({ client }: { client: DaemonClient }): ReactElement {
  const { t } = useTranslation();
  const load = useRemoteApprovals(client);
  const [pendingBypass, setPendingBypass] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);

  const toggleBypass = useCallback(
    async (next: boolean) => {
      setError(null);
      // ADR-0096 §3: turning it on goes through a dialog that names the consequence.
      if (next) {
        const confirmed = await confirmDialog({
          title: t("remoteApprovals.confirmTitle"),
          message: t("remoteApprovals.confirmMessage"),
          confirmLabel: t("remoteApprovals.confirmAction"),
          cancelLabel: t("remoteApprovals.cancel"),
          destructive: true,
        });
        if (!confirmed) return;
      }
      setPendingBypass(next);
      try {
        await client.setRemoteApprovalsBypass(next);
      } catch (failure) {
        setError(rpcErrorMessage(failure));
      } finally {
        setPendingBypass(null);
      }
    },
    [client, t],
  );

  if (load.status === "forbidden") return <NoPermission />;
  if (load.status === "loading")
    return <Text style={settingsStyles.rowHint}>{t("remoteApprovals.loading")}</Text>;
  if (load.status === "failed") return <Text style={settingsStyles.rowError}>{load.message}</Text>;

  const { bypass, rules } = load.state;
  return (
    <View>
      <SettingsCard testID="remote-machines-card">
        <SettingsRow label={t("remoteApprovals.bypass")} hint={t("remoteApprovals.bypassHint")}>
          <Switch
            value={pendingBypass ?? bypass}
            disabled={pendingBypass !== null}
            onValueChange={toggleBypass}
            accessibilityLabel={t("remoteApprovals.bypass")}
            testID="remote-machines-bypass"
          />
        </SettingsRow>
        {error ? (
          <View style={settingsStyles.row}>
            <Text accessibilityRole="alert" style={settingsStyles.rowError}>
              {error}
            </Text>
          </View>
        ) : null}
      </SettingsCard>
      <Text style={styles.listTitle}>{t("remoteApprovals.allowed")}</Text>
      {rules.length === 0 ? (
        <SettingsCard testID="remote-machines-empty">
          <SettingsRow label={t("remoteApprovals.empty")} />
        </SettingsCard>
      ) : (
        <SettingsCard testID="remote-machines-rules">
          {rules.map((rule) => (
            <RuleRow key={rule.id} client={client} rule={rule} />
          ))}
        </SettingsCard>
      )}
    </View>
  );
}

function RuleRow({
  client,
  rule,
}: {
  client: DaemonClient;
  rule: RemoteApprovalsState["rules"][number];
}): ReactElement {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const row = remoteRuleRow(rule);
  const remove = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      await client.removeRemoteApproval(rule.id);
    } catch (failure) {
      setError(rpcErrorMessage(failure));
      setBusy(false);
    }
  }, [client, rule.id]);
  return (
    <SettingsRow
      label={row.title}
      hint={row.detail}
      error={error ?? undefined}
      testID={`remote-machines-rule-${rule.id}`}
    >
      <Button
        variant="outline"
        size="sm"
        onPress={remove}
        loading={busy}
        testID={`remote-machines-remove-${rule.id}`}
      >
        {t("remoteApprovals.remove")}
      </Button>
    </SettingsRow>
  );
}

const styles = StyleSheet.create((theme) => ({
  listTitle: {
    fontSize: theme.fontSize.xs,
    color: theme.colors.foregroundMuted,
    marginTop: theme.spacing[4],
    marginBottom: theme.spacing[3],
    marginLeft: theme.spacing[1],
  },
}));
