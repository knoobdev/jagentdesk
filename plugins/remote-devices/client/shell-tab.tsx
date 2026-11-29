import { useCallback, useEffect, useMemo, useRef, useState, type Ref } from "react";
import { Text, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { RotateCcw } from "lucide-react-native";
import {
  Alert,
  Button,
  TerminalEmulator,
  toXtermTheme,
  type TerminalEmulatorHandle,
  type Theme,
} from "../../../packages/app/src/plugins/builtin/host-api";
import { errorMessage, type RemoteDevicesApi } from "./api";
import { createLineEndingFixer } from "./model";
import type { RemoteDeviceView } from "./types";

// Shell tab (spec 45.2): a terminal on the device through `remote_devices.shell.*`, drawn with the
// app's own terminal emulator (the same one workspace terminals and the pod shell use) in the
// theme's terminal palette (spec 38 §3.2).

type TerminalPalette = Theme["colors"]["terminal"];

function DeviceTerminal({
  palette,
  emulatorRef,
  streamKey,
  onInput,
  onResize,
}: {
  palette?: TerminalPalette;
  emulatorRef: Ref<TerminalEmulatorHandle>;
  streamKey: string;
  onInput: (data: string) => void;
  onResize: (input: { rows: number; cols: number }) => void;
}) {
  const xtermTheme = useMemo(() => (palette ? toXtermTheme(palette) : undefined), [palette]);
  return (
    <TerminalEmulator
      ref={emulatorRef}
      streamKey={streamKey}
      supportsTerminalInputModeReplay={false}
      characterWidths="graphemes"
      scrollbackLines={5000}
      fontSize={13}
      xtermTheme={xtermTheme}
      onInput={onInput}
      onResize={onResize}
      testId="remote-device-terminal"
    />
  );
}

const ThemedDeviceTerminal = withUnistyles(DeviceTerminal, (theme) => ({
  palette: theme.colors.terminal,
}));

const encoder = new TextEncoder();
const DEFAULT_SIZE = { cols: 100, rows: 30 };

type ShellPhase =
  | { kind: "starting" }
  | { kind: "open"; shellId: string }
  | { kind: "exited"; code: number | null }
  | { kind: "failed"; error: string };

export function ShellTab({
  api,
  device,
}: {
  api: RemoteDevicesApi | null;
  device: RemoteDeviceView;
}) {
  const { t } = useTranslation();
  const emulatorRef = useRef<TerminalEmulatorHandle>(null);
  const [phase, setPhase] = useState<ShellPhase>({ kind: "starting" });
  const [generation, setGeneration] = useState(0);
  const shellIdRef = useRef<string | null>(null);
  const sizeRef = useRef(DEFAULT_SIZE);
  const enabled = device.online && device.policy.allowShell;

  useEffect(() => {
    if (!api || !enabled) return undefined;
    let cancelled = false;
    // Output can arrive before the open response names the shell; hold it until then.
    const early = new Map<string, string[]>();
    const fixLineEndings = createLineEndingFixer();
    shellIdRef.current = null;
    setPhase({ kind: "starting" });
    const stop = api.subscribe((message) => {
      if (message.type === "remote_devices.shell.output") {
        const { shellId, data } = message.payload as { shellId: string; data: string };
        if (shellId === shellIdRef.current)
          emulatorRef.current?.writeOutput(encoder.encode(fixLineEndings(data)));
        else if (!shellIdRef.current) early.set(shellId, [...(early.get(shellId) ?? []), data]);
      } else if (message.type === "remote_devices.shell.exited") {
        const { shellId, exitCode } = message.payload as {
          shellId: string;
          exitCode: number | null;
        };
        if (shellId === shellIdRef.current) {
          shellIdRef.current = null;
          setPhase({ kind: "exited", code: exitCode });
        }
      }
    });
    void api
      .call("remote_devices.shell.open.request", {
        key: device.key,
        ...sizeRef.current,
      })
      .then(({ shellId }) => {
        if (!shellId) throw new Error(t("remoteDevices.shell.exitedNoCode"));
        if (cancelled) {
          void api.call("remote_devices.shell.close.request", { shellId }).catch(() => {});
          return undefined;
        }
        shellIdRef.current = shellId;
        for (const data of early.get(shellId) ?? [])
          emulatorRef.current?.writeOutput(encoder.encode(fixLineEndings(data)));
        early.clear();
        setPhase({ kind: "open", shellId });
        return undefined;
      })
      .catch((error: unknown) => {
        if (!cancelled) setPhase({ kind: "failed", error: errorMessage(error) });
      });
    return () => {
      cancelled = true;
      stop();
      const shellId = shellIdRef.current;
      shellIdRef.current = null;
      if (shellId) void api.call("remote_devices.shell.close.request", { shellId }).catch(() => {});
    };
  }, [api, device.key, enabled, generation, t]);

  const handleInput = useCallback(
    (data: string) => {
      const shellId = shellIdRef.current;
      if (!api || !shellId) return;
      void api.call("remote_devices.shell.input.request", { shellId, data }).catch(() => {});
    },
    [api],
  );
  const handleResize = useCallback(
    ({ rows, cols }: { rows: number; cols: number }) => {
      if (rows <= 0 || cols <= 0) return;
      sizeRef.current = { rows, cols };
      const shellId = shellIdRef.current;
      if (!api || !shellId) return;
      void api.call("remote_devices.shell.resize.request", { shellId, rows, cols }).catch(() => {});
    },
    [api],
  );
  const restart = useCallback(() => {
    emulatorRef.current?.clear();
    setGeneration((value) => value + 1);
  }, []);

  if (!device.policy.allowShell)
    return <Text style={styles.muted}>{t("remoteDevices.shell.disabled")}</Text>;
  return (
    <View style={styles.root} testID="remote-device-shell-tab">
      {phase.kind === "starting" ? (
        <Text style={styles.muted}>{t("remoteDevices.shell.starting")}</Text>
      ) : null}
      {phase.kind === "failed" ? (
        <Alert variant="error" title={t("remoteDevices.shell.failed", { error: phase.error })} />
      ) : null}
      {phase.kind === "exited" || phase.kind === "failed" ? (
        <View style={styles.exited}>
          {phase.kind === "exited" ? (
            <Text style={styles.muted} testID="remote-device-shell-exited">
              {phase.code === null
                ? t("remoteDevices.shell.exitedNoCode")
                : t("remoteDevices.shell.exited", { code: phase.code })}
            </Text>
          ) : null}
          <Button
            size="sm"
            variant="outline"
            leftIcon={RotateCcw}
            onPress={restart}
            testID="remote-device-shell-restart"
          >
            {t("remoteDevices.shell.restart")}
          </Button>
        </View>
      ) : null}
      <View style={styles.terminal}>
        <ThemedDeviceTerminal
          emulatorRef={emulatorRef}
          streamKey={`remote-device-shell:${device.key}:${generation}`}
          onInput={handleInput}
          onResize={handleResize}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  root: { flex: 1, minHeight: 0, gap: theme.spacing[2] },
  muted: { fontSize: 14, color: theme.colors.foregroundMuted },
  exited: { flexDirection: "row", alignItems: "center", gap: theme.spacing[3] },
  terminal: {
    flex: 1,
    minHeight: 280,
    padding: theme.spacing[3],
    borderRadius: 14,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.terminal.background,
    overflow: "hidden",
  },
}));
