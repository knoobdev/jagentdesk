import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import type { FigcraftFile, FigcraftWebFile } from "@jagentdesk/protocol/figcraft/rpc-schemas";
import type { Theme } from "../../../packages/app/src/plugins/builtin/host-api";

// Native fallback of the embedded editor (spec 48.2): FigCraft's egui canvas runs only in a
// browser engine, so iOS and Android show previews and the agent chat; the web and Electron
// implementation is editor-frame.web.tsx.

export interface EditorFrameProps {
  serverId: string;
  file: Pick<FigcraftFile, "path" | "name" | "mtime_ms">;
  webFiles: FigcraftWebFile[];
  version: string;
  dark: boolean;
  /** The page to open on (a page tile was clicked); used for the first open only. */
  page?: string | null;
  /** The part of `page` to open, for a Figma page kept in parts (spec 48.2a). */
  part?: number | null;
  /** Changes when the user presses Reload after "This file changed on disk.". */
  reloadToken: number;
  onDirty: (dirty: boolean) => void;
  onSaved: (mtime_ms: number | null, path: string) => void;
  onSaveFailed: (name: string, reason: string) => void;
  onReady?: () => void;
}

export function FigcraftEditorFrame(_props: EditorFrameProps) {
  const { t } = useTranslation();
  return (
    <View style={styles.center}>
      <Text style={styles.text}>{t("figcraft.grid.openOnComputer")}</Text>
    </View>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: theme.spacing[6] },
  text: { color: theme.colors.foregroundMuted, fontSize: theme.fontSize.sm, textAlign: "center" },
}));
