import { useEffect, useState, type ReactElement } from "react";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import type {
  DaemonClientsSnapshot,
  DaemonSessionSummary,
} from "@jagentdesk/protocol/daemon-clients";
import { StatusBadge } from "@/components/ui/status-badge";
import { useHostFeature } from "@/runtime/host-features";
import { useHostRuntimeClient, useHostRuntimeIsConnected } from "@/runtime/host-runtime";
import { SettingsSection } from "@/screens/settings/settings-section";
import { settingsStyles } from "@/styles/settings";
import { formatTimeAgo } from "@/utils/time";

type ClientsState =
  | { status: "loading" }
  | { status: "ready"; sessions: DaemonSessionSummary[] }
  | { status: "error"; message: string };

/**
 * Settings → Host → Pair device: the clients connected to this host right now (ADR-0087,
 * Paseo #11209). Named "Connected clients" so it does not read as the Devices section of spec 45.
 * Needs the host's `connectedClients` feature and the `access.manage` permission.
 */
export function ConnectedClientsSection({ serverId }: { serverId: string }): ReactElement | null {
  const { t } = useTranslation();
  const supported = useHostFeature(serverId, "connectedClients");
  const state = useConnectedClients(serverId, supported);
  if (!supported) return null;
  return (
    <SettingsSection title={t("connectedClients.title")} testID="connected-clients-section">
      <ConnectedClientsBody state={state} t={t} />
    </SettingsSection>
  );
}

function useConnectedClients(serverId: string, enabled: boolean): ClientsState {
  const client = useHostRuntimeClient(serverId);
  const connected = useHostRuntimeIsConnected(serverId);
  const [state, setState] = useState<ClientsState>({ status: "loading" });
  useEffect(() => {
    if (!enabled || !client || !connected) return;
    setState({ status: "loading" });
    const observation = client.observeConnectedClients();
    const apply = (snapshot: DaemonClientsSnapshot) =>
      setState({ status: "ready", sessions: snapshot.sessions });
    const unsubscribe = observation.subscribe({
      snapshot: apply,
      update: (message) => {
        if (message.type === "daemon.clients.changed") apply(message.payload);
      },
      error: (error) =>
        setState({
          status: "error",
          message: error instanceof Error ? error.message : String(error),
        }),
    });
    return () => {
      unsubscribe();
      void observation.release().catch(() => undefined);
    };
  }, [client, connected, enabled]);
  return state;
}

function ConnectedClientsBody({ state, t }: { state: ClientsState; t: TFunction }) {
  if (state.status === "loading") {
    return <Text style={settingsStyles.rowHint}>{t("connectedClients.loading")}</Text>;
  }
  if (state.status === "error") {
    return (
      <Text style={settingsStyles.rowHint} testID="connected-clients-error">
        {t("connectedClients.errorTitle")}: {state.message}
      </Text>
    );
  }
  if (state.sessions.length === 0) {
    return <Text style={settingsStyles.rowHint}>{t("connectedClients.empty")}</Text>;
  }
  return (
    <View style={settingsStyles.card} testID="connected-clients-list">
      {state.sessions.map((session, index) => (
        <ConnectedClientRow key={session.sessionId} session={session} isFirst={index === 0} t={t} />
      ))}
    </View>
  );
}

function ConnectedClientRow({
  session,
  isFirst,
  t,
}: {
  session: DaemonSessionSummary;
  isFirst: boolean;
  t: TFunction;
}) {
  const kind = clientKindLabel(session, t);
  // OS and the address the daemon saw are additive fields from newer daemons (Paseo #11902).
  const os = [session.osName, session.osVersion].filter(Boolean).join(" ") || null;
  const details = [
    transportLabel(session, t),
    os,
    session.remoteIp ?? null,
    session.appVersion ? `v${session.appVersion}` : null,
    formatTimeAgo(new Date(session.connectedAt)),
  ].filter((part): part is string => part !== null);
  return (
    <View
      style={isFirst ? settingsStyles.row : [settingsStyles.row, settingsStyles.rowBorder]}
      testID={`connected-client-${session.sessionId}`}
    >
      <View style={settingsStyles.rowContent}>
        <Text style={settingsStyles.rowTitle} numberOfLines={1}>
          {session.name ?? kind}
        </Text>
        <Text style={settingsStyles.rowHint} numberOfLines={1}>
          {session.name ? `${kind} · ${details.join(" · ")}` : details.join(" · ")}
        </Text>
      </View>
      {session.isCurrentSession ? (
        <StatusBadge label={t("connectedClients.thisDevice")} variant="success" size="xs" />
      ) : null}
    </View>
  );
}

function clientKindLabel(session: DaemonSessionSummary, t: TFunction): string {
  if (session.clientType === "hub") return t("connectedClients.kind.hub");
  if (session.appKind === "desktop") return t("connectedClients.kind.desktop");
  if (session.appKind === "web" || session.platform === "web")
    return t("connectedClients.kind.web");
  if (session.platform === "ios" || session.platform === "android")
    return t("connectedClients.kind.mobile");
  if (
    session.platform === "macos" ||
    session.platform === "linux" ||
    session.platform === "windows"
  )
    return t("connectedClients.kind.desktop");
  return t("connectedClients.kind.client");
}

function transportLabel(session: DaemonSessionSummary, t: TFunction): string {
  switch (session.transport) {
    case "local":
    case "local_ipc":
      return t("connectedClients.transport.local");
    case "tailscale":
      return t("connectedClients.transport.tailscale");
    case "relay":
      return t("connectedClients.transport.relay");
    case "hub":
      return t("connectedClients.transport.hub");
    case "via":
      return t("connectedClients.transport.viaHost");
    case "direct":
      return t("connectedClients.transport.direct");
  }
}
