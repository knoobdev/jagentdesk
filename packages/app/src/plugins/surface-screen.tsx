import { LoadingSpinner } from "@/components/ui/loading-spinner";
import {
  resolvePluginSurfacePlaceholder,
  type PluginSurfacePlaceholderStatus,
} from "./surface-contribution";
import { router, useLocalSearchParams } from "expo-router";
import type { PluginSurfaceProps, PluginScreenProps } from "@jagentdesk/plugin/client";
import type { PluginTheme } from "@jagentdesk/plugin";
import { ChevronDown, X } from "lucide-react-native";
import { useCallback, useMemo, useRef, useState, type ComponentType } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { HeaderIconBadge } from "@/components/headers/header-icon-badge";
import { HeaderToggleButton } from "@/components/headers/header-toggle-button";
import { ScreenHeader } from "@/components/headers/screen-header";
import { ScreenTitle } from "@/components/headers/screen-title";
import { SidebarMenuToggle } from "@/components/headers/sidebar-menu-toggle";
import { HostPicker } from "@/components/hosts/host-picker";
import { useIsCompactFormFactor } from "@/constants/layout";
import {
  useHostRuntimeClient,
  useHostRuntimeConnectionStatus,
  useHosts,
} from "@/runtime/host-runtime";
import type { Theme } from "@/styles/theme";
import type { ShortcutKey } from "@/utils/format-shortcut";
import { usePluginHostNavigation } from "./host-navigation";
import { resolvePluginIcon } from "./icons";
import { toPluginTheme } from "./theme";
import { useInstalledPlugin, usePluginInstallations, usePluginCatalogStatus } from "./registry";
import { buildPluginSurfaceRoute } from "./routes";
import { pluginScreensHostKey, rememberPluginContributionHost } from "./contribution-host";
import { SurfaceErrorBoundary } from "./surface-error-boundary";
import type { DaemonClient } from "@jagentdesk/client/internal/daemon-client";
import { PluginRuntimeBoundary } from "./runtime-boundary";
import { PluginSurfaceScope } from "./shortcuts";
import { useIsFocused } from "expo-router/react-navigation";
import {
  getPluginSurfaceContributionServerIds,
  resolvePluginSurfaceContribution,
  type PluginSurfaceContributionIdentity,
} from "./surface-contribution";

const EMPTY_SHORTCUT_KEYS: ShortcutKey[] = [];
const mutedColorMapping = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const pluginThemeMapping = (theme: Theme) => ({
  theme: toPluginTheme(theme),
});
const ThemedLoadingSpinner = withUnistyles(LoadingSpinner);
const ThemedX = withUnistyles(X);
const ThemedChevronDown = withUnistyles(ChevronDown);

function PluginSurfacePlaceholder({ status }: { status: PluginSurfacePlaceholderStatus }) {
  if (status === "loading")
    return (
      <View
        testID="plugin-surface-loading"
        accessibilityRole="progressbar"
        accessibilityLabel="Loading plugin"
        style={styles.loading}
      >
        <ThemedLoadingSpinner size="large" uniProps={mutedColorMapping} />
      </View>
    );
  const messages = {
    offline: "Plugin host is offline.",
    error: "Could not load plugins. Reconnect to try again.",
    unavailable: "This plugin surface is unavailable.",
  };
  return <Text style={styles.errorText}>{messages[status]}</Text>;
}

function routeParam(value: string | string[] | undefined): string {
  return typeof value === "string" ? value : "";
}

function PluginHeaderIcon({
  Icon,
  color = "",
}: {
  Icon: ReturnType<typeof resolvePluginIcon>;
  color?: string;
}) {
  return <Icon size={16} color={color} />;
}

const ThemedPluginHeaderIcon = withUnistyles(PluginHeaderIcon);

function SurfaceRenderer({
  Surface,
  client,
  plugin,
  layout,
  host,
  theme,
  params,
}: {
  Surface: ComponentType<PluginScreenProps>;
  client: DaemonClient;
  plugin: NonNullable<ReturnType<typeof useInstalledPlugin>>;
  layout: PluginSurfaceProps["layout"];
  host: PluginSurfaceProps["host"];
  theme: PluginTheme;
  params: Record<string, string>;
}) {
  const navigation = usePluginHostNavigation(host.id);
  const focused = useIsFocused();
  return (
    <PluginRuntimeBoundary plugin={plugin} client={client}>
      {/* Paseo #12122: the screen's action scopes take the keys only while it is in front. */}
      <PluginSurfaceScope active={focused}>
        <Surface
          theme={theme}
          host={host}
          layout={layout}
          navigation={navigation}
          params={params}
        />
      </PluginSurfaceScope>
    </PluginRuntimeBoundary>
  );
}

const ThemedSurfaceRenderer = withUnistyles(SurfaceRenderer);

function resolvePlatform(): PluginSurfaceProps["layout"]["platform"] {
  if (Platform.OS === "ios") return "ios";
  if (Platform.OS === "android") return "android";
  return "web";
}

function PluginHostSwitcher({
  serverId,
  pluginId,
  identity,
  serverIds,
}: {
  serverId: string;
  pluginId: string;
  identity: PluginSurfaceContributionIdentity;
  serverIds: string[];
}) {
  const allHosts = useHosts();
  const hosts = useMemo(
    () => allHosts.filter((host) => serverIds.includes(host.serverId)),
    [allHosts, serverIds],
  );
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<View | null>(null);
  const selectedLabel = hosts.find((host) => host.serverId === serverId)?.label ?? serverId;
  const selectHost = useCallback(
    (nextServerId: string) => {
      rememberPluginContributionHost(`${pluginId}/${identity.kind}/${identity.id}`, nextServerId);
      rememberPluginContributionHost(pluginScreensHostKey(pluginId), nextServerId);
      router.replace(buildPluginSurfaceRoute(nextServerId, pluginId, identity));
    },
    [identity, pluginId],
  );
  const openPicker = useCallback(() => setOpen(true), []);
  const show = serverIds.length > 1 && hosts.length > 1;
  if (!show) return null;

  return (
    <HostPicker
      hosts={hosts}
      value={serverId}
      onSelect={selectHost}
      open={open}
      onOpenChange={setOpen}
      anchorRef={anchorRef}
      title="Choose plugin host"
      desktopPlacement="bottom-start"
    >
      <View ref={anchorRef} collapsable={false}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Plugin host: ${selectedLabel}`}
          testID="plugin-host-switcher"
          onPress={openPicker}
          style={styles.hostSwitcher}
        >
          <Text numberOfLines={1} style={styles.hostSwitcherText}>
            {selectedLabel}
          </Text>
          <ThemedChevronDown size={14} uniProps={mutedColorMapping} />
        </Pressable>
      </View>
    </HostPicker>
  );
}

export function PluginSurfaceScreen() {
  const params = useLocalSearchParams<{
    serverId?: string | string[];
    pluginId?: string | string[];
    contributionKind?: string | string[];
    contributionId?: string | string[];
  }>();
  const serverId = routeParam(params.serverId);
  const pluginId = routeParam(params.pluginId);
  const contributionKind = routeParam(params.contributionKind);
  const contributionId = routeParam(params.contributionId);
  const identity = useMemo<PluginSurfaceContributionIdentity | null>(() => {
    if (contributionKind !== "sidebar" && contributionKind !== "surface") return null;
    return { kind: contributionKind, id: contributionId };
  }, [contributionId, contributionKind]);
  const plugin = useInstalledPlugin(serverId, pluginId);
  const installations = usePluginInstallations(pluginId);
  const hosts = useHosts();
  const client = useHostRuntimeClient(serverId);
  const connectionStatus = useHostRuntimeConnectionStatus(serverId);
  const catalogStatus = usePluginCatalogStatus(serverId);
  const placeholderStatus = resolvePluginSurfacePlaceholder({ connectionStatus, catalogStatus });
  const compact = useIsCompactFormFactor();
  const { sidebarItem, surface } = useMemo(
    () => resolvePluginSurfaceContribution(plugin, identity),
    [identity, plugin],
  );
  const hostLabel = hosts.find((host) => host.serverId === serverId)?.label ?? serverId;
  const contributionServerIds = useMemo(
    () =>
      identity ? getPluginSurfaceContributionServerIds(installations, pluginId, identity) : [],
    [identity, installations, pluginId],
  );
  const screenParams = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(params).flatMap(([key, value]) =>
          key.startsWith("pluginParam.") && typeof value === "string"
            ? [[key.slice(12), value]]
            : [],
        ),
      ),
    [params],
  );
  const title =
    sidebarItem?.title ??
    (typeof surface?.title === "function" ? surface.title(screenParams) : surface?.title) ??
    surface?.id ??
    (pluginId || "Plugin");
  const Icon = sidebarItem ? resolvePluginIcon(sidebarItem.icon) : null;
  const close = useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace(`/h/${encodeURIComponent(serverId)}`);
  }, [serverId]);
  const layout = useMemo(() => ({ compact, platform: resolvePlatform() }), [compact]);
  const host = useMemo(() => ({ id: serverId, label: hostLabel }), [hostLabel, serverId]);
  const headerLeft = useMemo(
    () => (
      <>
        <SidebarMenuToggle />
        {Icon ? (
          <HeaderIconBadge>
            <ThemedPluginHeaderIcon Icon={Icon} uniProps={mutedColorMapping} />
          </HeaderIconBadge>
        ) : null}
        <ScreenTitle>{title}</ScreenTitle>
      </>
    ),
    [Icon, title],
  );
  const headerRight = useMemo(
    () => (
      <>
        {identity ? (
          <PluginHostSwitcher
            serverId={serverId}
            pluginId={pluginId}
            identity={identity}
            serverIds={contributionServerIds}
          />
        ) : null}
        <HeaderToggleButton
          accessibilityLabel="Close plugin"
          onPress={close}
          testID="plugin-surface-close"
          tooltipKeys={EMPTY_SHORTCUT_KEYS}
          tooltipLabel="Close"
          tooltipSide="bottom"
        >
          <ThemedX size={18} uniProps={mutedColorMapping} />
        </HeaderToggleButton>
      </>
    ),
    [close, contributionServerIds, identity, pluginId, serverId],
  );

  return (
    <View style={styles.screen}>
      <ScreenHeader left={headerLeft} right={headerRight} />
      <View style={styles.body}>
        {plugin && surface && client ? (
          <SurfaceErrorBoundary
            key={`${serverId}/${pluginId}/${identity?.kind}/${contributionId}`}
            installation={plugin}
            Surface={surface.Component}
          >
            <ThemedSurfaceRenderer
              Surface={surface.Component}
              params={screenParams}
              client={client}
              plugin={plugin}
              host={host}
              layout={layout}
              uniProps={pluginThemeMapping}
            />
          </SurfaceErrorBoundary>
        ) : (
          <PluginSurfacePlaceholder status={placeholderStatus} />
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  screen: {
    flex: 1,
    backgroundColor: theme.colors.surface0,
  },
  body: {
    flex: 1,
  },
  loading: { flex: 1, alignItems: "center", justifyContent: "center" },
  errorText: {
    color: theme.colors.statusDanger,
    padding: theme.spacing[4],
  },
  hostSwitcher: {
    maxWidth: 180,
    minHeight: 32,
    paddingHorizontal: theme.spacing[2],
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[1],
    borderRadius: theme.borderRadius.md,
    backgroundColor: theme.colors.surface1,
  },
  hostSwitcherText: {
    flexShrink: 1,
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.base,
  },
}));
