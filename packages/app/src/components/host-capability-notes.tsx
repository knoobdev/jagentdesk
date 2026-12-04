import { useCallback, useState } from "react";
import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import type { HostCapability, HostCapabilityId } from "@jagentdesk/protocol/host-capabilities";
import { InstallToolButton, ToolInstallPanel } from "@/components/host-tool-install";
import { useSessionStore } from "@/stores/session-store";
import { settingsStyles } from "@/styles/settings";
import type { Theme } from "@/styles/theme";

export interface HostCapabilityNote {
  id: HostCapabilityId;
  /** What the capability lets the user do on this page ("iPhones and iPads"). */
  label: string;
}

/** Probe reasons are clauses; a note shows each as its own sentence. */
export function capabilityNoteSentence(reason: string): string {
  const trimmed = reason.trim();
  if (!trimmed) return trimmed;
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

/**
 * A feature's missing host tools, one row per capability with an install action where the
 * installer has the tool. A missing tool limits part of a page; it never turns the feature off
 * (spec 26 / ADR-0085). Shows nothing while the host is checking or when every tool is there.
 */
export function HostCapabilityNotes({
  serverId,
  notes,
  intro,
  testID = "host-capability-notes",
}: {
  serverId: string;
  notes: readonly HostCapabilityNote[];
  intro?: string;
  testID?: string;
}) {
  const capabilities = useSessionStore(
    (state) => state.sessions[serverId]?.serverInfo?.capabilities?.host,
  );
  const rows = notes.flatMap((note) => {
    const capability = capabilities?.[note.id];
    return capability && capability.state !== "available" ? [{ ...note, capability }] : [];
  });
  if (rows.length === 0) return null;
  return (
    <View style={settingsStyles.card} testID={testID}>
      {intro ? <Text style={styles.intro}>{intro}</Text> : null}
      {rows.map((row, index) => (
        <NoteRow
          key={row.id}
          serverId={serverId}
          id={row.id}
          label={row.label}
          capability={row.capability}
          first={index === 0 && !intro}
        />
      ))}
    </View>
  );
}

function NoteRow({
  serverId,
  id,
  label,
  capability,
  first,
}: {
  serverId: string;
  id: HostCapabilityId;
  label: string;
  capability: HostCapability;
  first: boolean;
}) {
  const [installing, setInstalling] = useState<string | null>(null);
  const handleClose = useCallback(() => setInstalling(null), []);
  return (
    <View
      style={[settingsStyles.row, !first && settingsStyles.rowBorder]}
      testID={`host-capability-note-${id}`}
    >
      <View style={settingsStyles.rowContent}>
        <Text style={settingsStyles.rowTitle}>{label}</Text>
        {capability.reason ? (
          <Text style={settingsStyles.rowHint}>{capabilityNoteSentence(capability.reason)}</Text>
        ) : null}
        {installing ? (
          <ToolInstallPanel serverId={serverId} tool={installing} onClose={handleClose} />
        ) : null}
      </View>
      {installing
        ? null
        : capability.installable.map((tool) => (
            <InstallToolButton key={tool} tool={tool} onPress={setInstalling} />
          ))}
    </View>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  intro: {
    fontSize: theme.fontSize.sm,
    color: theme.colors.foregroundMuted,
    paddingHorizontal: theme.spacing[4],
    paddingTop: theme.spacing[3],
    paddingBottom: theme.spacing[1],
  },
}));
