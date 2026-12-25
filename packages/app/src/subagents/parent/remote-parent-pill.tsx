import { getRemoteParentServerId } from "@jagentdesk/protocol/agent-labels";
import type { ReactElement } from "react";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { Server } from "lucide-react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { composerPillStyles } from "@/composer/pill-styles";
import { useHosts } from "@/runtime/host-runtime";
import { useSessionStore } from "@/stores/session-store";
import type { Theme } from "@/styles/theme";

const ThemedServer = withUnistyles(Server);
const mutedColorMapping = (theme: Theme) => ({ color: theme.colors.foregroundMuted });

/** The host that created this agent when it is not this one (spec 39.4); null otherwise. */
export function useRemoteParentServerId(serverId: string, agentId: string): string | null {
  return useSessionStore((state) => {
    const session = state.sessions[serverId];
    const agent = session?.agents.get(agentId) ?? session?.agentDetails.get(agentId);
    return agent ? getRemoteParentServerId(agent.labels, serverId) : null;
  });
}

/**
 * "From Laptop" on an agent another host's agent created (spec 39.4). This host treats it as a
 * root agent, so it has no way back to a parent here; the pill only says where it came from.
 */
export function RemoteParentPill({ parentServerId }: { parentServerId: string }): ReactElement {
  const { t } = useTranslation();
  const hostLabel = useHosts().find((host) => host.serverId === parentServerId)?.label ?? null;
  const label = hostLabel
    ? t("connectedHosts.views.fromHost", { host: hostLabel })
    : t("connectedHosts.views.fromAnotherHost");
  return (
    <View
      style={[composerPillStyles.body, styles.body]}
      accessibilityLabel={label}
      testID="composer-remote-parent-pill"
    >
      <ThemedServer size={14} uniProps={mutedColorMapping} />
      <Text style={[composerPillStyles.label, styles.label]} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  body: { flexShrink: 1, minWidth: 0, gap: theme.spacing[1.5], paddingLeft: theme.spacing[2] },
  label: { flexShrink: 1, maxWidth: { xs: 160, md: 240 } },
}));
