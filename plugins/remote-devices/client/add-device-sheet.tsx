import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { SvgXml } from "react-native-svg";
import * as QRCode from "qrcode";
import { Check, Copy, Download, ShieldCheck } from "lucide-react-native";
import {
  AdaptiveModalSheet,
  Alert,
  Button,
  Clipboard,
  openExternalUrl,
  useSessionStore,
  useToast,
  type SheetHeader,
  type Theme,
} from "../../../packages/app/src/plugins/builtin/host-api";
import { errorMessage, type RemoteDevicesApi } from "./api";
import {
  ADD_DEVICE_KINDS,
  agentDownloads,
  formatCountdown,
  formatSas,
  osLine,
  RELEASES_BASE_URL,
  type AddDeviceKind,
} from "./model";
import { openDevice } from "./nav";
import { storeOffer, useHostDevices } from "./store";
import type { RemoteDevicePairingOffer } from "./types";
import { themed } from "./ui";

// Add device (spec 45.1): pick the kind → download link of the agent for this host's release →
// setup code / QR (10 minutes, counting down) → the device shows six digits, the app shows the same
// six with "Approve" / "Reject" → the device is Online. Then the per-OS permission steps.

const PERMISSION_STEPS: Record<AddDeviceKind, number> = {
  windows: 4,
  macos: 5,
  linux: 4,
  android: 5,
  ios: 5,
};

const DownloadGlyph = themed(Download);
const CopyGlyph = themed(Copy);
const CheckGlyph = themed(Check);
const ShieldGlyph = themed(ShieldCheck);
const fgTint = (theme: Theme) => ({ color: theme.colors.foreground });
const mutedTint = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const successTint = (theme: Theme) => ({ color: theme.colors.statusSuccess });

function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

function useQrSvg(link: string | null): string | null {
  const [svg, setSvg] = useState<string | null>(null);
  useEffect(() => {
    if (!link) {
      setSvg(null);
      return undefined;
    }
    let cancelled = false;
    void QRCode.toString(link, { type: "svg", errorCorrectionLevel: "M", margin: 2 })
      .then((xml) => {
        if (!cancelled) setSvg(xml);
        return undefined;
      })
      .catch(() => {
        if (!cancelled) setSvg(null);
      });
    return () => {
      cancelled = true;
    };
  }, [link]);
  return svg;
}

const SNAP_POINTS = ["92%"];
const SELECTED = { selected: true } as const;
const UNSELECTED = { selected: false } as const;

function KindChip({
  kind,
  active,
  onPick,
}: {
  kind: AddDeviceKind;
  active: boolean;
  onPick: (kind: AddDeviceKind) => void;
}) {
  const { t } = useTranslation();
  const press = useCallback(() => onPick(kind), [kind, onPick]);
  return (
    <Pressable
      style={active ? styles.kindActive : styles.kind}
      onPress={press}
      accessibilityRole="button"
      accessibilityState={active ? SELECTED : UNSELECTED}
      testID={`remote-add-kind-${kind}`}
    >
      <Text style={active ? styles.kindTextActive : styles.kindText}>
        {t(`remoteDevices.add.kinds.${kind}`)}
      </Text>
    </Pressable>
  );
}

function DownloadRow({ label, fileName, url }: { label: string; fileName: string; url: string }) {
  const toast = useToast();
  const open = useCallback(() => {
    void openExternalUrl(url).catch((error: unknown) => toast.error(errorMessage(error)));
  }, [toast, url]);
  return (
    <Pressable
      style={styles.download}
      onPress={open}
      accessibilityRole="link"
      testID={`remote-add-asset-${fileName}`}
    >
      <DownloadGlyph size={16} uniProps={fgTint} />
      <View style={styles.downloadText}>
        <Text style={styles.downloadLabel}>{label}</Text>
        <Text style={styles.downloadFile} numberOfLines={1}>
          {fileName}
        </Text>
      </View>
    </Pressable>
  );
}

function CopyButton({ value, testID }: { value: string; testID: string }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const copy = useCallback(() => {
    void Clipboard.setStringAsync(value).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
      return undefined;
    });
  }, [value]);
  return (
    <Pressable style={styles.copy} onPress={copy} accessibilityRole="button" testID={testID}>
      {copied ? (
        <CheckGlyph size={14} uniProps={successTint} />
      ) : (
        <CopyGlyph size={14} uniProps={mutedTint} />
      )}
      <Text style={styles.copyText}>
        {copied ? t("remoteDevices.add.copied") : t("remoteDevices.add.copy")}
      </Text>
    </Pressable>
  );
}

/** "Confirm the code": the six digits both sides show, with Approve / Reject (ADR-0002). */
export function SasConfirm({
  offer,
  busy,
  onApprove,
  onReject,
}: {
  offer: RemoteDevicePairingOffer;
  busy: boolean;
  onApprove: () => void;
  onReject: () => void;
}) {
  const { t } = useTranslation();
  const device = offer.device;
  return (
    <View style={styles.sas} testID="remote-add-sas">
      <ShieldGlyph size={28} uniProps={fgTint} />
      <Text style={styles.sasBody}>
        {t("remoteDevices.sas.body", { name: device?.name ?? "" })}
      </Text>
      {device ? (
        <Text style={styles.sasDevice}>
          {t("remoteDevices.sas.deviceLine", {
            os: osLine({
              platform: device.platform,
              osVersion: device.osVersion,
              model: device.model ?? null,
            }),
            version: device.agentVersion,
          })}
        </Text>
      ) : null}
      <Text style={styles.sasCode} testID="remote-add-sas-code" selectable>
        {formatSas(offer.code ?? "")}
      </Text>
      <Text style={styles.sasHint}>{t("remoteDevices.sas.mismatch")}</Text>
      <View style={styles.sasActions}>
        <Button variant="outline" onPress={onReject} disabled={busy} testID="remote-add-sas-reject">
          {t("remoteDevices.sas.reject")}
        </Button>
        <Button
          variant="default"
          onPress={onApprove}
          disabled={busy}
          testID="remote-add-sas-approve"
        >
          {t("remoteDevices.sas.approve")}
        </Button>
      </View>
    </View>
  );
}

function PairingCode({
  offer,
  now,
  onNewCode,
}: {
  offer: RemoteDevicePairingOffer | null;
  now: number;
  onNewCode: () => void;
}) {
  const { t } = useTranslation();
  const qr = useQrSvg(offer?.state === "waiting" ? offer.link : null);
  if (!offer) return <Text style={styles.muted}>{t("remoteDevices.add.starting")}</Text>;
  const remaining = offer.expiresAt - now;
  if (offer.state === "cancelled" || remaining <= 0) {
    const reason = offer.reason ?? "expired";
    const known = ["expired", "declined", "cancelled", "connection_lost"].includes(reason);
    return (
      <View style={styles.ended} testID="remote-add-ended">
        <Text style={styles.muted}>
          {known
            ? t(`remoteDevices.add.cancelled.${reason}`)
            : t("remoteDevices.add.cancelled.generic", { reason })}
        </Text>
        <Button size="sm" variant="outline" onPress={onNewCode} testID="remote-add-new-code">
          {t("remoteDevices.add.newCode")}
        </Button>
      </View>
    );
  }
  return (
    <View style={styles.pairing}>
      <View style={styles.codeColumn}>
        <Text style={styles.muted}>{t("remoteDevices.add.pairHint")}</Text>
        {offer.setupCode ? (
          <View style={styles.codeBlock}>
            <Text style={styles.label}>{t("remoteDevices.add.setupCode")}</Text>
            <View style={styles.codeRow}>
              <Text style={styles.code} selectable testID="remote-add-setup-code">
                {offer.setupCode}
              </Text>
              <CopyButton value={offer.setupCode} testID="remote-add-copy-code" />
            </View>
          </View>
        ) : (
          <Text style={styles.muted}>{t("remoteDevices.add.noRelayCode")}</Text>
        )}
        <Text style={styles.countdown} testID="remote-add-countdown">
          {t("remoteDevices.add.expiresIn", { time: formatCountdown(remaining) })}
        </Text>
        <View style={styles.codeRow}>
          <Text style={styles.label}>{t("remoteDevices.add.link")}</Text>
          <CopyButton value={offer.link} testID="remote-add-copy-link" />
        </View>
      </View>
      {qr ? (
        <View style={styles.qr} testID="remote-add-qr">
          <SvgXml xml={qr} width={168} height={168} />
        </View>
      ) : null}
    </View>
  );
}

export function AddDeviceSheet({
  api,
  serverId,
  visible,
  onClose,
}: {
  api: RemoteDevicesApi | null;
  serverId: string;
  visible: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const [kind, setKind] = useState<AddDeviceKind>("windows");
  const [offerId, setOfferId] = useState<string | null>(null);
  const [beginError, setBeginError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const offer = useHostDevices(serverId, (state) =>
    offerId ? (state.offers[offerId] ?? null) : null,
  );
  const hostVersion = useSessionStore(
    (state) => state.sessions[serverId]?.serverInfo?.version ?? null,
  );
  const downloads = useMemo(() => agentDownloads(kind, hostVersion), [hostVersion, kind]);
  const now = useNow(visible && offer?.state === "waiting");

  const begin = useCallback(() => {
    if (!api) return;
    setBeginError(null);
    setOfferId(null);
    void api
      .call<{ offer: RemoteDevicePairingOffer | null }>("remote_devices.pairing.begin.request")
      .then(({ offer: created }) => {
        if (!created) throw new Error(t("remoteDevices.add.expired"));
        storeOffer(serverId, created);
        setOfferId(created.offerId);
        return undefined;
      })
      .catch((error: unknown) => setBeginError(errorMessage(error)));
  }, [api, serverId, t]);

  useEffect(() => {
    if (visible && !offerId && !beginError) begin();
  }, [begin, beginError, offerId, visible]);

  const close = useCallback(() => {
    if (api && offer && (offer.state === "waiting" || offer.state === "comparing"))
      void api
        .call("remote_devices.pairing.cancel.request", { offerId: offer.offerId })
        .catch(() => {});
    setOfferId(null);
    setBeginError(null);
    onClose();
  }, [api, offer, onClose]);

  const decide = useCallback(
    (accepted: boolean) => {
      if (!api || !offer) return;
      setBusy(true);
      void api
        .call<{ offer: RemoteDevicePairingOffer | null }>(
          "remote_devices.pairing.approve.request",
          {
            offerId: offer.offerId,
            accepted,
          },
        )
        .then(({ offer: next }) => {
          if (next) storeOffer(serverId, next);
          return undefined;
        })
        .catch((error: unknown) => toast.error(errorMessage(error)))
        .finally(() => setBusy(false));
    },
    [api, offer, serverId, toast],
  );
  const approve = useCallback(() => decide(true), [decide]);
  const reject = useCallback(() => decide(false), [decide]);
  const openPaired = useCallback(() => {
    const key = offer?.deviceId;
    close();
    if (key) openDevice(key, "screen");
  }, [close, offer?.deviceId]);

  const comparing = offer?.state === "comparing";
  const completed = offer?.state === "completed";
  const header = useMemo<SheetHeader>(
    () => ({
      title: comparing ? t("remoteDevices.sas.title") : t("remoteDevices.add.title"),
      subtitle: comparing ? undefined : t("remoteDevices.add.description"),
    }),
    [comparing, t],
  );

  let body: ReactNode;
  if (offer && comparing) {
    body = <SasConfirm offer={offer} busy={busy} onApprove={approve} onReject={reject} />;
  } else if (completed && offer) {
    body = (
      <View style={styles.sas} testID="remote-add-completed">
        <CheckGlyph size={28} uniProps={successTint} />
        <Text style={styles.sasBody}>
          {t("remoteDevices.add.completed", { name: offer.device?.name ?? "" })}
        </Text>
        <View style={styles.sasActions}>
          <Button variant="outline" onPress={close} testID="remote-add-done">
            {t("remoteDevices.add.done")}
          </Button>
          {offer.deviceId ? (
            <Button variant="default" onPress={openPaired} testID="remote-add-open-device">
              {t("remoteDevices.add.openDevice")}
            </Button>
          ) : null}
        </View>
      </View>
    );
  } else {
    body = (
      <ScrollView contentContainerStyle={styles.body}>
        <Text style={styles.label}>{t("remoteDevices.add.chooseKind")}</Text>
        <View style={styles.kinds}>
          {ADD_DEVICE_KINDS.map((entry) => (
            <KindChip key={entry} kind={entry} active={kind === entry} onPick={setKind} />
          ))}
        </View>
        {kind === "ios" ? <Alert variant="info" title={t("remoteDevices.add.iosHost")} /> : null}
        <Text style={styles.step}>{t("remoteDevices.add.step1")}</Text>
        {downloads.length > 0 ? (
          <View style={styles.downloads}>
            {downloads.map((entry) => (
              <DownloadRow
                key={entry.fileName}
                label={t(`remoteDevices.add.assets.${entry.labelKey}`)}
                fileName={entry.fileName}
                url={entry.url}
              />
            ))}
          </View>
        ) : (
          <View style={styles.downloads}>
            <Text style={styles.muted}>{t("remoteDevices.add.noRelease")}</Text>
            <DownloadRow
              label={t("remoteDevices.add.allReleases")}
              fileName={RELEASES_BASE_URL}
              url={RELEASES_BASE_URL}
            />
          </View>
        )}
        <Text style={styles.step}>{t("remoteDevices.add.step2")}</Text>
        {beginError ? (
          <Alert variant="error" title={t("remoteDevices.add.beginFailed", { error: beginError })}>
            <Button size="sm" variant="outline" onPress={begin} testID="remote-add-retry">
              {t("remoteDevices.retry")}
            </Button>
          </Alert>
        ) : (
          <PairingCode offer={offer} now={now} onNewCode={begin} />
        )}
        <Text style={styles.step}>{t("remoteDevices.add.step3")}</Text>
        <View style={styles.steps} testID={`remote-add-steps-${kind}`}>
          {Array.from({ length: PERMISSION_STEPS[kind] }, (_, index) => (
            <View key={index} style={styles.stepRow}>
              <Text style={styles.stepIndex}>{index + 1}</Text>
              <Text style={styles.stepText}>
                {t(`remoteDevices.permissions.${kind}.s${index + 1}`)}
              </Text>
            </View>
          ))}
        </View>
      </ScrollView>
    );
  }

  return (
    <AdaptiveModalSheet
      visible={visible}
      onClose={close}
      header={header}
      desktopMaxWidth={640}
      snapPoints={SNAP_POINTS}
      testID="remote-add-device-sheet"
    >
      {body}
    </AdaptiveModalSheet>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  body: { gap: theme.spacing[3], paddingBottom: theme.spacing[4] },
  label: {
    fontSize: 13,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foregroundMuted,
  },
  muted: { fontSize: 14, color: theme.colors.foregroundMuted },
  kinds: { flexDirection: "row", flexWrap: "wrap", gap: theme.spacing[2] },
  kind: {
    paddingHorizontal: theme.spacing[3],
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
  },
  kindActive: {
    paddingHorizontal: theme.spacing[3],
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: theme.colors.foreground,
    backgroundColor: theme.colors.surface2,
  },
  kindText: { fontSize: 14, color: theme.colors.foreground },
  kindTextActive: {
    fontSize: 14,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foreground,
  },
  step: {
    marginTop: theme.spacing[2],
    fontSize: 15,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
  },
  downloads: { gap: theme.spacing[1] },
  download: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[3],
    minHeight: 44,
    paddingHorizontal: theme.spacing[3],
    borderRadius: 10,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
  },
  downloadText: { flex: 1, minWidth: 0 },
  downloadLabel: {
    fontSize: 14,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foreground,
  },
  downloadFile: { fontSize: 12, color: theme.colors.foregroundMuted },
  pairing: {
    flexDirection: { xs: "column", md: "row" },
    gap: theme.spacing[4],
    padding: theme.spacing[4],
    borderRadius: 14,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
  },
  codeColumn: { flex: 1, gap: theme.spacing[2] },
  codeBlock: { gap: 4 },
  codeRow: { flexDirection: "row", alignItems: "center", gap: theme.spacing[3] },
  code: {
    fontSize: 30,
    fontWeight: theme.fontWeight.semibold,
    letterSpacing: 2,
    color: theme.colors.foreground,
    fontFamily: theme.fontFamily.mono,
  },
  countdown: { fontSize: 13, color: theme.colors.foregroundMuted, fontVariant: ["tabular-nums"] },
  copy: { flexDirection: "row", alignItems: "center", gap: 4, paddingVertical: 4 },
  copyText: { fontSize: 13, color: theme.colors.foregroundMuted },
  qr: {
    alignSelf: "center",
    padding: 8,
    borderRadius: 10,
    backgroundColor: "#FFFFFF",
  },
  ended: { flexDirection: "row", alignItems: "center", gap: theme.spacing[3], flexWrap: "wrap" },
  steps: { gap: theme.spacing[2] },
  stepRow: { flexDirection: "row", gap: theme.spacing[3] },
  stepIndex: {
    width: 22,
    height: 22,
    borderRadius: 11,
    textAlign: "center",
    lineHeight: 22,
    fontSize: 12,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
    backgroundColor: theme.colors.surface2,
  },
  stepText: { flex: 1, fontSize: 14, lineHeight: 20, color: theme.colors.foreground },
  sas: { alignItems: "center", gap: theme.spacing[3], paddingVertical: theme.spacing[4] },
  sasBody: { fontSize: 15, textAlign: "center", color: theme.colors.foreground, maxWidth: 440 },
  sasDevice: { fontSize: 13, color: theme.colors.foregroundMuted },
  sasCode: {
    fontSize: 44,
    fontWeight: theme.fontWeight.semibold,
    letterSpacing: 6,
    color: theme.colors.foreground,
    fontFamily: theme.fontFamily.mono,
    fontVariant: ["tabular-nums"],
  },
  sasHint: {
    fontSize: 13,
    color: theme.colors.foregroundMuted,
    textAlign: "center",
    maxWidth: 440,
  },
  sasActions: { flexDirection: "row", gap: theme.spacing[3], marginTop: theme.spacing[2] },
}));
