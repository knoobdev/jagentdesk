import { useCallback, useEffect, useState, type ReactNode } from "react";
import { HostRouteProvider, useHostRouteServerId } from "@/navigation/host-route-context";
import { useIsFocused } from "expo-router/react-navigation";
import { RetainedPanelActivity } from "@/components/retained-panel";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { builtinPluginForRoute } from "./registry";
import { useBuiltinPluginEnabled, useBuiltinPlugins } from "./hooks";
import type { BuiltinPluginId } from "@jagentdesk/protocol/builtin-plugins";
import { builtinPluginCascade } from "@jagentdesk/protocol/builtin-plugins";
import { confirmDialog } from "@/utils/confirm-dialog";

/**
 * "Plugin turned off" with a permission-gated "Turn on" (spec 36.3). A feature that depends on
 * another one's service passes its own `title` and `turnOnLabel` (ADR-0085's Sideload card).
 */
export function BuiltinPluginTurnOnCard({
  serverId,
  id,
  title,
  turnOnLabel,
  testID = "builtin-plugin-turned-off",
}: {
  serverId: string;
  id: BuiltinPluginId;
  title?: string;
  turnOnLabel?: string;
  testID?: string;
}) {
  const { t } = useTranslation();
  const state = useBuiltinPlugins(serverId);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const plugin = state.data?.plugins.find((entry) => entry.id === id);
  // On but unable to run here (its OS runs none of its host capabilities, or a dependency is
  // missing) is not "turned off": only the user's switch says that.
  const unavailableHere = plugin?.enabled === true && !plugin.available;
  const enable = useCallback(async () => {
    setPending(true);
    setError(null);
    try {
      const plugins = state.data?.plugins ?? [];
      const related = builtinPluginCascade(plugins, id, true);
      if (related.length) {
        const names = plugins
          .filter((entry) => related.includes(entry.id))
          .map((entry) => entry.name)
          .join(", ");
        const question = t("builtinPlugins.alsoTurnOn", { names });
        if (!(await confirmDialog({ title: question, message: question }))) return;
      }
      await state.set(id, true, related.length > 0);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setPending(false);
    }
  }, [id, state, t]);
  return (
    <View style={styles.container}>
      <Alert
        title={
          title ??
          (unavailableHere ? t("builtinPlugins.unavailableOnHost") : t("builtinPlugins.turnedOff"))
        }
        description={plugin?.unavailableReason}
        testID={testID}
      >
        {state.data?.canManage && plugin?.available ? (
          <Button
            variant="outline"
            size="sm"
            disabled={pending || !state.connected}
            onPress={enable}
          >
            {pending ? t("builtinPlugins.turningOn") : (turnOnLabel ?? t("builtinPlugins.turnOn"))}
          </Button>
        ) : null}
      </Alert>
      {error || state.isError ? (
        <Alert variant="error" title={error ?? state.error?.message ?? ""} />
      ) : null}
    </View>
  );
}

export function BuiltinPluginScreenBoundary({
  serverId,
  id,
  children,
}: {
  serverId: string;
  id: BuiltinPluginId;
  children: ReactNode;
}) {
  const enabled = useBuiltinPluginEnabled(serverId, id);
  return enabled ? children : <BuiltinPluginTurnOnCard serverId={serverId} id={id} />;
}
function BuiltinHostScreenLayout({
  children,
  routeName,
}: {
  children: ReactNode;
  routeName: string;
}) {
  const serverId = useHostRouteServerId();
  const id = builtinPluginForRoute(`/h/_/${routeName}`);
  if (!serverId || !id) return children;
  return (
    <BuiltinPluginScreenActivity>
      <BuiltinPluginScreenBoundary serverId={serverId} id={id}>
        {children}
      </BuiltinPluginScreenBoundary>
    </BuiltinPluginScreenActivity>
  );
}

// The host stack keeps a plugin screen mounted under the route the user moved to. Spec 47.1:
// its polls and live views (useSurfaceInView) stop until the route is focused again.
function BuiltinPluginScreenActivity({ children }: { children: ReactNode }) {
  const focused = useIsFocused();
  return <RetainedPanelActivity active={focused}>{children}</RetainedPanelActivity>;
}

// Spec 47.1: a screen the user left more than five minutes ago gives its tree back. Module stores
// keep what the screen needs to come back (selection, last opened item); only component state and
// the subscriptions its components hold are dropped. Workspace and agent screens keep their tree:
// they hold chats and terminals whose own residency rules apply.
export const LEFT_SCREEN_UNMOUNT_MS = 5 * 60_000;
const RETAINED_HOST_ROUTES = new Set(["index", "workspace/[workspaceId]/index", "agent/[agentId]"]);

interface ScreenFocusEvents {
  isFocused(): boolean;
  addListener(type: "focus" | "blur", callback: () => void): () => void;
}

export function UnmountWhenLeft({
  navigation,
  children,
}: {
  navigation: ScreenFocusEvents;
  children: ReactNode;
}) {
  const [left, setLeft] = useState(false);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const cancel = () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
    };
    const arm = () => {
      cancel();
      timer = setTimeout(() => setLeft(true), LEFT_SCREEN_UNMOUNT_MS);
    };
    const show = () => {
      cancel();
      setLeft(false);
    };
    if (!navigation.isFocused()) arm();
    const offFocus = navigation.addListener("focus", show);
    const offBlur = navigation.addListener("blur", arm);
    return () => {
      cancel();
      offFocus();
      offBlur();
    };
  }, [navigation]);
  return left ? null : children;
}

/**
 * The router keeps one host navigator, so a page of another host can open inside the one that is
 * mounted. Each page therefore reads the host of its own route, not of the navigator around it.
 */
function PageHostProvider({ params, children }: { params: unknown; children: ReactNode }) {
  const navigatorServerId = useHostRouteServerId();
  const pageServerId = (params as { serverId?: unknown } | undefined)?.serverId;
  const serverId = typeof pageServerId === "string" ? pageServerId : navigatorServerId;
  if (!serverId) return children;
  return <HostRouteProvider serverId={serverId}>{children}</HostRouteProvider>;
}

// Keep the host navigator mounted: removing it drops its local serverId params on native/web.
// Gate each screen's content so hidden workspace screens retain their own route and state.
export function builtinPluginScreenLayout({
  children,
  route,
  navigation,
}: {
  children: ReactNode;
  route: { name: string; params?: unknown };
  navigation: ScreenFocusEvents;
}) {
  const screen = (
    <PageHostProvider params={route.params}>
      <BuiltinHostScreenLayout routeName={route.name}>{children}</BuiltinHostScreenLayout>
    </PageHostProvider>
  );
  return RETAINED_HOST_ROUTES.has(route.name) ? (
    screen
  ) : (
    <UnmountWhenLeft navigation={navigation}>{screen}</UnmountWhenLeft>
  );
}
const styles = StyleSheet.create((theme) => ({
  container: {
    flex: 1,
    padding: theme.spacing[6],
    gap: theme.spacing[3],
    backgroundColor: theme.colors.surface0,
  },
}));
