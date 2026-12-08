import { Text, View } from "react-native";
import { ArrowLeftToLine, KeyRound, LogIn, RotateCw, Settings, Trash2 } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { Button } from "@/components/ui/button";
import { LoadingSpinner } from "@/components/ui/loading-spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatConnectionStatus } from "@/utils/daemons";
import { resolveHostPasswordRefusal } from "@/hosts/host-password-refusal";
import type {
  WorkspaceLoadingSource,
  WorkspaceRouteState,
} from "@/screens/workspace/workspace-route-state";
import type { Theme } from "@/styles/theme";

const ThemedLoadingSpinner = withUnistyles(LoadingSpinner);
const foregroundMutedColorMapping = (theme: Theme) => ({
  color: theme.colors.foregroundMuted,
});

interface WorkspaceRouteStateActions {
  onRetryHost: () => void;
  onManageHost: () => void;
  onRelogin: () => void;
  onEnterPassword: () => void;
  onRemoveHost: () => void;
  onRecreateLocalHost: () => void;
  onDismissMissingWorkspace: () => void;
  onRecoverWorkspace: () => void;
  onRetryRecoveryInspection: () => void;
}

export function renderWorkspaceRouteGate(input: {
  state: WorkspaceRouteState;
  actions: WorkspaceRouteStateActions;
}): React.ReactNode {
  switch (input.state.kind) {
    case "loading":
      return (
        <WorkspaceConnecting waitingFor={input.state.waitingFor} hostName={input.state.hostName} />
      );
    case "missing":
      return (
        <WorkspaceEmptyState
          titleKey="workspace.route.recovery.unavailableTitle"
          hostName={input.state.hostName}
          onDismiss={input.actions.onDismissMissingWorkspace}
        />
      );
    case "archived":
      return (
        <ArchivedWorkspaceRecovery
          state={input.state}
          onRecover={input.actions.onRecoverWorkspace}
        />
      );
    case "needsHostUpgrade":
      return (
        <WorkspaceEmptyState
          titleKey="workspace.route.needsHostUpgrade"
          hostName={input.state.hostName}
          onDismiss={input.actions.onDismissMissingWorkspace}
        />
      );
    case "unreachable":
      return (
        <WorkspaceUnreachable
          state={input.state}
          onRetry={input.actions.onRetryHost}
          onManageHost={input.actions.onManageHost}
          onRelogin={input.actions.onRelogin}
          onEnterPassword={input.actions.onEnterPassword}
          onRemoveHost={input.actions.onRemoveHost}
        />
      );
    case "localRetriesExhausted":
      return (
        <WorkspaceLocalRetriesExhausted
          state={input.state}
          onRecreate={input.actions.onRecreateLocalHost}
          onManageHost={input.actions.onManageHost}
        />
      );
    case "recoveryUnavailable":
      return (
        <WorkspaceEmptyState
          titleKey="workspace.route.recovery.unavailableTitle"
          description={input.state.message}
          onDismiss={input.actions.onDismissMissingWorkspace}
        />
      );
    case "recoveryInspectionFailed":
      return (
        <WorkspaceRecoveryInspectionFailed
          state={input.state}
          onRetry={input.actions.onRetryRecoveryInspection}
          onDismiss={input.actions.onDismissMissingWorkspace}
        />
      );
    case "ready":
    case "reconnecting":
      return null;
  }
}

function getWorkspaceHostStateTitle(
  state: Extract<WorkspaceRouteState, { kind: "unreachable" }>,
  t: ReturnType<typeof useTranslation>["t"],
): string {
  if (state.connectionStatus === "connecting" || state.connectionStatus === "idle") {
    return t("workspace.route.connecting");
  }
  if (state.connectionStatus === "offline") {
    return t("workspace.route.hostOffline", { hostName: state.hostName });
  }
  return t("workspace.route.cannotReachHost", { hostName: state.hostName });
}

/**
 * A workspace the store does not hold yet. The local cache read is too short to label; a wait on
 * the host says whether it is the connection or the workspace itself (Paseo #11348).
 */
function WorkspaceConnecting({
  waitingFor,
  hostName,
}: {
  waitingFor: WorkspaceLoadingSource;
  hostName: string;
}) {
  const { t } = useTranslation();

  return (
    <View style={styles.emptyState} testID="workspace-loading">
      <ThemedLoadingSpinner size="small" uniProps={foregroundMutedColorMapping} />
      {waitingFor === "cache" ? null : (
        <View style={styles.textStack}>
          <Text style={styles.title}>
            {waitingFor === "connection"
              ? t("workspace.route.connecting")
              : t("workspace.route.loading")}
          </Text>
          <Text style={styles.description}>{hostName}</Text>
        </View>
      )}
    </View>
  );
}

function ArchivedWorkspaceRecovery({
  state,
  onRecover,
}: {
  state: Extract<WorkspaceRouteState, { kind: "archived" }>;
  onRecover: () => void;
}) {
  const { t } = useTranslation();
  const { recovery } = state;
  const isRestoring = recovery.phase === "restoring";
  let actionLabel = t("workspace.route.recovery.unarchiveAction");
  if (recovery.recovery.action === "restore") {
    actionLabel = t("workspace.route.recovery.restoreAction");
  }
  if (recovery.phase === "failed") {
    actionLabel = t("common.actions.retry");
  }
  let description: string;
  if (recovery.recovery.action === "restore" && recovery.recovery.branch) {
    description = t("workspace.route.recovery.restoreDescription", {
      workspaceName: recovery.recovery.workspaceName,
      branch: recovery.recovery.branch,
    });
  } else if (recovery.recovery.action === "restore") {
    description = t("workspace.route.recovery.restoreWithoutBranchDescription", {
      workspaceName: recovery.recovery.workspaceName,
    });
  } else {
    description = t("workspace.route.recovery.unarchiveDescription", {
      workspaceName: recovery.recovery.workspaceName,
    });
  }

  return (
    <View style={styles.emptyState}>
      {isRestoring ? (
        <ThemedLoadingSpinner size="small" uniProps={foregroundMutedColorMapping} />
      ) : null}
      <View style={styles.textStack}>
        <Text style={styles.title}>
          {isRestoring
            ? t("workspace.route.recovery.restoringTitle")
            : t("workspace.route.recovery.archivedTitle")}
        </Text>
        <Text style={styles.description}>{description}</Text>
        {recovery.error ? (
          <Text style={styles.error} testID="workspace-recovery-error">
            {recovery.error}
          </Text>
        ) : null}
      </View>
      <View style={styles.actions}>
        <Button
          size="sm"
          variant="default"
          leftIcon={isRestoring ? undefined : RotateCw}
          onPress={onRecover}
          disabled={isRestoring}
          testID="workspace-recovery-action"
        >
          {isRestoring ? t("workspace.route.recovery.restoringAction") : actionLabel}
        </Button>
      </View>
    </View>
  );
}

function WorkspaceRecoveryInspectionFailed({
  state,
  onRetry,
  onDismiss,
}: {
  state: Extract<WorkspaceRouteState, { kind: "recoveryInspectionFailed" }>;
  onRetry: () => void;
  onDismiss: () => void;
}) {
  const { t } = useTranslation();
  return (
    <View style={styles.emptyState}>
      <View style={styles.textStack}>
        <Text style={styles.title}>{t("workspace.route.recovery.checkFailedTitle")}</Text>
        <Text style={styles.error}>{state.error}</Text>
      </View>
      <View style={styles.actions}>
        <Button size="sm" variant="default" leftIcon={RotateCw} onPress={onRetry}>
          {t("common.actions.retry")}
        </Button>
        <Button size="sm" variant="outline" leftIcon={ArrowLeftToLine} onPress={onDismiss}>
          {t("common.actions.back")}
        </Button>
      </View>
    </View>
  );
}

function WorkspaceUnreachable({
  state,
  onRetry,
  onManageHost,
  onRelogin,
  onEnterPassword,
  onRemoveHost,
}: {
  state: Extract<WorkspaceRouteState, { kind: "unreachable" }>;
  onRetry: () => void;
  onManageHost: () => void;
  onRelogin: () => void;
  onEnterPassword: () => void;
  onRemoveHost: () => void;
}) {
  const { t } = useTranslation();
  // Paseo #11895: a Direct password refusal is recovered here, without leaving the route.
  const passwordRefusal = resolveHostPasswordRefusal(state);
  const canRetry = state.connectionStatus === "offline" || state.connectionStatus === "error";
  const isConnecting = state.connectionStatus === "connecting" || state.connectionStatus === "idle";

  return (
    <View style={styles.emptyState}>
      {isConnecting ? (
        <ThemedLoadingSpinner size="small" uniProps={foregroundMutedColorMapping} />
      ) : null}
      <View style={styles.textStack}>
        <Text style={styles.title}>{getWorkspaceHostStateTitle(state, t)}</Text>
        <Text style={styles.description}>
          {isConnecting
            ? state.hostName
            : t("workspace.route.hostStatus", {
                status: formatConnectionStatus(state.connectionStatus),
              })}
        </Text>
        {canRetry && state.isTailnet ? (
          <Text style={styles.description}>{t("workspace.route.tailnetNeedsLogin")}</Text>
        ) : null}
        {state.lastError ? (
          <Tooltip delayDuration={0} enabledOnDesktop enabledOnMobile={false}>
            <TooltipTrigger asChild>
              <Text style={styles.error} numberOfLines={3}>
                {state.lastError}
              </Text>
            </TooltipTrigger>
            <TooltipContent side="top" align="center" offset={8}>
              <Text style={styles.errorTooltip}>{state.lastError}</Text>
            </TooltipContent>
          </Tooltip>
        ) : null}
      </View>
      {canRetry ? (
        <View style={styles.actions}>
          {passwordRefusal ? (
            <Button
              size="sm"
              variant="default"
              leftIcon={KeyRound}
              onPress={onEnterPassword}
              testID="workspace-enter-password"
            >
              {t("hostPasswordRefusal.enterAction")}
            </Button>
          ) : null}
          <Button
            size="sm"
            variant={passwordRefusal ? "outline" : "default"}
            leftIcon={RotateCw}
            onPress={onRetry}
          >
            {t("common.actions.retry")}
          </Button>
          {state.isTailnet ? (
            <Button size="sm" variant="outline" leftIcon={LogIn} onPress={onRelogin}>
              {t("workspace.route.loginAgain")}
            </Button>
          ) : null}
          <Button size="sm" variant="outline" leftIcon={Settings} onPress={onManageHost}>
            {t("workspace.route.manageHost")}
          </Button>
          <Button size="sm" variant="outline" leftIcon={Trash2} onPress={onRemoveHost}>
            {t("workspace.route.removeHost")}
          </Button>
        </View>
      ) : null}
    </View>
  );
}

function WorkspaceLocalRetriesExhausted({
  state,
  onRecreate,
  onManageHost,
}: {
  state: Extract<WorkspaceRouteState, { kind: "localRetriesExhausted" }>;
  onRecreate: () => void;
  onManageHost: () => void;
}) {
  const { t } = useTranslation();
  return (
    <View style={styles.emptyState}>
      <View style={styles.textStack}>
        <Text style={styles.title}>
          {t("workspace.route.localRetriesExhaustedTitle", { hostName: state.hostName })}
        </Text>
        <Text style={styles.description}>
          {t("workspace.route.localRetriesExhaustedDescription")}
        </Text>
        {state.lastError ? (
          <Text style={styles.error} numberOfLines={3}>
            {state.lastError}
          </Text>
        ) : null}
      </View>
      <View style={styles.actions}>
        <Button size="sm" variant="default" leftIcon={Trash2} onPress={onRecreate}>
          {t("workspace.route.localRetriesExhaustedAction")}
        </Button>
        <Button size="sm" variant="outline" leftIcon={Settings} onPress={onManageHost}>
          {t("workspace.route.manageHost")}
        </Button>
      </View>
    </View>
  );
}

function WorkspaceEmptyState({
  titleKey,
  hostName,
  description,
  onDismiss,
}: {
  titleKey: "workspace.route.needsHostUpgrade" | "workspace.route.recovery.unavailableTitle";
  hostName?: string;
  description?: string;
  onDismiss: () => void;
}) {
  const { t } = useTranslation();

  return (
    <View style={styles.emptyState}>
      <View style={styles.textStack}>
        <Text style={styles.title}>{t(titleKey)}</Text>
        <Text style={styles.description}>{description ?? hostName}</Text>
      </View>
      <View style={styles.actions}>
        <Button size="sm" variant="default" leftIcon={ArrowLeftToLine} onPress={onDismiss}>
          {t("common.actions.back")}
        </Button>
      </View>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  emptyState: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: theme.spacing[3],
    paddingHorizontal: theme.spacing[6],
  },
  textStack: {
    alignItems: "center",
    gap: theme.spacing[2],
    maxWidth: 520,
  },
  title: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.base,
    fontWeight: theme.fontWeight.normal,
    textAlign: "center",
  },
  description: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
    textAlign: "center",
  },
  error: {
    color: theme.colors.destructive,
    fontSize: theme.fontSize.sm,
    lineHeight: Math.round(theme.fontSize.sm * 1.4),
    textAlign: "center",
  },
  errorTooltip: {
    color: theme.colors.popoverForeground,
    fontSize: theme.fontSize.sm,
    maxWidth: 420,
  },
  actions: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    flexWrap: "wrap",
    gap: theme.spacing[2],
  },
}));
