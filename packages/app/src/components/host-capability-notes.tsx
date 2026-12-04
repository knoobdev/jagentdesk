import { useCallback, useState } from "react";
import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import type { HostCapability, HostCapabilityId } from "@jagentdesk/protocol/host-capabilities";
import { InstallToolButton, ToolInstallPanel } from "@/components/host-tool-install";
import { useSessionStore } from "@/stores/session-store";
import type { Theme } from "@/styles/theme";

export interface HostCapabilityNote {
  id: HostCapabilityId;
  /** Who the line is about, shown before the reason ("Android"). */
  label: string;
}

/** Probe reasons are clauses; a note shows each as its own sentence. */
export function capabilityNoteSentence(reason: string): string {
  const trimmed = reason.trim();
  if (!trimmed) return trimmed;
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

/** The notes whose capability the host reports as missing; empty while the host is checking. */
export function useMissingHostCapabilities(
  serverId: string,
  notes: readonly HostCapabilityNote[],
): (HostCapabilityNote & { capability: HostCapability })[] {
  const capabilities = useSessionStore(
    (state) => state.sessions[serverId]?.serverInfo?.capabilities?.host,
  );
  return notes.flatMap((note) => {
    const capability = capabilities?.[note.id];
    return capability && capability.state !== "available" ? [{ ...note, capability }] : [];
  });
}

/**
 * A feature's missing host tools as lines inside the card they limit, each with an install
 * action where the installer has the tool (spec 26: the Device card of Sideload's Install tab).
 * A missing tool limits part of a page; it never turns the feature off (ADR-0085). There is no
 * separate notes card at the top of a page.
 */
export function HostCapabilityLines({
  serverId,
  notes,
}: {
  serverId: string;
  notes: readonly HostCapabilityNote[];
}) {
  const rows = useMissingHostCapabilities(serverId, notes);
  if (rows.length === 0) return null;
  return (
    <View style={styles.lines}>
      {rows.map((row) => (
        <CapabilityLine
          key={row.id}
          serverId={serverId}
          id={row.id}
          label={row.label}
          capability={row.capability}
        />
      ))}
    </View>
  );
}

function CapabilityLine({
  serverId,
  id,
  label,
  capability,
}: {
  serverId: string;
  id: HostCapabilityId;
  label: string;
  capability: HostCapability;
}) {
  const [installing, setInstalling] = useState<string | null>(null);
  const handleClose = useCallback(() => setInstalling(null), []);
  const reason = capabilityNoteSentence(capability.reason ?? "");
  return (
    <View testID={`host-capability-note-${id}`}>
      <View style={styles.line}>
        <Text style={styles.text}>{reason ? `${label}: ${reason}` : label}</Text>
        {installing
          ? null
          : capability.installable.map((tool) => (
              <InstallToolButton key={tool} tool={tool} onPress={setInstalling} />
            ))}
      </View>
      {installing ? (
        <ToolInstallPanel serverId={serverId} tool={installing} onClose={handleClose} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  lines: { gap: theme.spacing[2] },
  line: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: theme.spacing[3],
  },
  text: {
    flex: 1,
    minWidth: 200,
    fontSize: theme.fontSize.sm,
    color: theme.colors.foregroundMuted,
  },
}));
