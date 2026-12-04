import { useMemo } from "react";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native-unistyles";
import { isElectronRuntime } from "@/desktop/host";
import { useRetainedPanelReleased } from "@/components/retained-panel";
import { withPreviewCsp } from "./html-preview-csp";

// `allow-scripts` alone: the file gets an opaque origin, so a plan page can run
// its own scripts (Excalidraw, charts) but cannot reach the JAgentDesk app's DOM,
// cookies, or storage, and cannot navigate the top window. Agent-written HTML is
// not trusted markup. No popup tokens — a preview is a viewer, not a browser, and
// escaping the sandbox to open one buys nothing for reading a local plan. The same
// isolation means storage APIs throw inside the frame; pages that want to persist
// state have to export.
//
// A sandboxed frame may still navigate *itself*, and nothing in CSP stops that
// (see html-preview-csp.ts). That is the one hole left on web, it is bounded to
// the page's own contents, and it is documented in SECURITY.md rather than papered
// over with a directive browsers ignore.
const SANDBOX = "allow-scripts";

// Electron rejects iframe navigations above 2 MiB of encoded URL bytes.
const MAX_DESKTOP_PREVIEW_URL_LENGTH = 2 * 1024 * 1024;

const iframeStyle = {
  flex: 1,
  minHeight: 0,
  border: "none",
  backgroundColor: "white",
} as const;

const styles = StyleSheet.create((theme) => ({
  status: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: theme.spacing[4],
  },
  statusText: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.base,
    textAlign: "center",
  },
}));

export function FileHtmlPreview({ html, testID }: { html: string; testID?: string }) {
  const { t } = useTranslation();
  // A document URL keeps fragment links within the preview instead of inheriting the app URL.
  const source = useMemo(
    () => `data:text/html;charset=utf-8,${encodeURIComponent(withPreviewCsp(html))}`,
    [html],
  );
  // A sandboxed frame is its own renderer process: a panel left for five minutes lets it go and
  // loads the document again when shown.
  const released = useRetainedPanelReleased();
  if (source.length > MAX_DESKTOP_PREVIEW_URL_LENGTH && isElectronRuntime()) {
    return (
      <View role="status" style={styles.status}>
        <Text style={styles.statusText}>{t("panels.file.tooLargeToDisplay")}</Text>
      </View>
    );
  }
  if (released) return <div data-testid={testID} style={iframeStyle} />;
  return (
    <iframe
      data-testid={testID}
      title={t("panels.file.editor.preview")}
      src={source}
      sandbox={SANDBOX}
      referrerPolicy="no-referrer"
      loading="eager"
      style={iframeStyle}
    />
  );
}
