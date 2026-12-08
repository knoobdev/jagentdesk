import type { PluginWorkspacePanelProps } from "@jagentdesk/plugin/client";
import { useActionHandler, useActionScope } from "@jagentdesk/plugin/client";
import { Shortcut } from "@jagentdesk/plugin/client/ui";
import { useCallback, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { findDecision } from "./decisions";

/** The decision id the panel was opened with, from `open({ panelId, params: { decision } })`. */
function decisionOf(params: object): string {
  const decision = "decision" in params ? params.decision : undefined;
  return typeof decision === "string" ? decision : "";
}

// JAgentDesk tabs have no `setTitle`: the tab keeps the panel title and the body names the decision.
export function DecisionPanel({ theme, params }: PluginWorkspacePanelProps) {
  const decision = decisionOf(params);
  const title = findDecision(decision)?.title ?? decision;
  const [submitted, setSubmitted] = useState(false);
  // Mod+Enter reaches this panel only while its pane is focused.
  useActionScope("decision");
  const submit = useCallback(() => setSubmitted(true), []);
  useActionHandler("decision.submit", submit, { enabled: !submitted });

  const styles = useMemo(
    () => ({
      panel: { flex: 1, gap: 12, padding: 16, backgroundColor: theme.colors.surface0 },
      row: { flexDirection: "row" as const, alignItems: "center" as const, gap: 8 },
      text: { color: theme.colors.foreground },
    }),
    [theme],
  );
  return (
    <View style={styles.panel}>
      <Text style={styles.text}>{title}</Text>
      <Text style={styles.text}>{submitted ? `Submitted: ${title}` : "Not submitted"}</Text>
      <Pressable
        accessibilityRole="button"
        disabled={submitted}
        style={styles.row}
        onPress={submit}
      >
        <Text style={styles.text}>Submit decision</Text>
        <Shortcut action="decision.submit" />
      </Pressable>
    </View>
  );
}
