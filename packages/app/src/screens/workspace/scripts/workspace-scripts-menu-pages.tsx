import { useCallback, useMemo, type ReactElement } from "react";
import { View } from "react-native";
import { Copy, Eye, Globe, Play, RotateCw, Square, SquareTerminal } from "lucide-react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSubTrigger,
  type MenuPageDefinition,
} from "@/components/ui/dropdown-menu";
import type { WorkspaceDescriptor } from "@/stores/session-store";
import type { Theme } from "@/styles/theme";
import { openServiceUrl } from "@/utils/open-service-url";
import type {
  WorkspaceScriptLinkKind,
  WorkspaceScriptLinkTarget,
} from "@/utils/workspace-script-links";
import { ExitCodeBadge, routeLabelKey, ScriptIcon } from "./script-marks";
import { scriptToneColorMapping, summarizeScripts, type ScriptsSummary } from "./script-status";
import {
  useWorkspaceScriptActions,
  type WorkspaceScriptActions,
} from "./use-workspace-script-actions";
import { useServiceTunnels, type ServiceTunnels } from "./use-service-tunnels";

type WorkspaceScript = WorkspaceDescriptor["scripts"][number];

const ThemedPlay = withUnistyles(Play);
const ThemedEye = withUnistyles(Eye);
const ThemedSquareTerminal = withUnistyles(SquareTerminal);
const ThemedCopy = withUnistyles(Copy);
const ThemedRotateCw = withUnistyles(RotateCw);
const ThemedSquare = withUnistyles(Square);
const ThemedGlobe = withUnistyles(Globe);

const mutedColorMapping = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const playFillTransparent = { fill: "transparent" };

const ROW_ICON_SIZE = 16;
const TRAILING_ICON_SIZE = 14;

const OPEN_SERVICE_ICON = <ThemedEye size={ROW_ICON_SIZE} uniProps={mutedColorMapping} />;
const VIEW_TERMINAL_ICON = (
  <ThemedSquareTerminal size={ROW_ICON_SIZE} uniProps={mutedColorMapping} />
);
const COPY_URL_ICON = <ThemedCopy size={ROW_ICON_SIZE} uniProps={mutedColorMapping} />;
const RESTART_ICON = <ThemedRotateCw size={ROW_ICON_SIZE} uniProps={mutedColorMapping} />;
const STOP_ICON = <ThemedSquare size={ROW_ICON_SIZE} uniProps={mutedColorMapping} />;
const TUNNEL_ICON = <ThemedGlobe size={ROW_ICON_SIZE} uniProps={mutedColorMapping} />;
const RUN_ICON = (
  <ThemedPlay size={ROW_ICON_SIZE} uniProps={mutedColorMapping} {...playFillTransparent} />
);

const SCRIPTS_PAGE_ID = "workspace-scripts";

function scriptPageId(scriptName: string): string {
  return `${SCRIPTS_PAGE_ID}/${scriptName}`;
}

export interface UseWorkspaceScriptsMenuPagesInput {
  serverId: string;
  workspaceId: string;
  scripts: WorkspaceDescriptor["scripts"];
  liveTerminalIds: readonly string[];
  onScriptTerminalStarted: (terminalId: string) => void;
  onViewTerminal: (terminalId: string) => void;
  onOpenUrlInBrowserTab: (url: string) => void;
}

export interface WorkspaceScriptsMenuPages {
  /** The root row that leads to the scripts page. Null when the workspace has no scripts. */
  trigger: ReactElement | null;
  pages: MenuPageDefinition[];
  /** A running service reports unhealthy, so the menu's own trigger should say so. */
  needsAttention: boolean;
}

/**
 * Workspace scripts as pages of a sheet menu: a Scripts row on the root, a page listing every
 * script, and one page per script.
 *
 * Every script gets a page whether or not it runs, so stopping one from its own page flips that
 * page to its stopped state instead of pulling it out from under the user.
 *
 * The actions live here rather than in a page, so call this from whatever owns the menu: a restart
 * finishes after the sheet has closed.
 */
export function useWorkspaceScriptsMenuPages({
  serverId,
  workspaceId,
  scripts,
  liveTerminalIds,
  onScriptTerminalStarted,
  onViewTerminal,
  onOpenUrlInBrowserTab,
}: UseWorkspaceScriptsMenuPagesInput): WorkspaceScriptsMenuPages {
  const { t } = useTranslation();
  const actions = useWorkspaceScriptActions({
    serverId,
    workspaceId,
    scripts,
    onScriptTerminalStarted,
  });
  const tunnels = useServiceTunnels(serverId, workspaceId);
  const summary = useMemo(() => summarizeScripts(scripts), [scripts]);

  const trigger = useMemo(
    () => (scripts.length === 0 ? null : <ScriptsMenuTrigger summary={summary} />),
    [scripts.length, summary],
  );

  const pages = useMemo<MenuPageDefinition[]>(() => {
    if (scripts.length === 0) return [];
    const liveTerminalIdSet = new Set(liveTerminalIds);
    return [
      {
        id: SCRIPTS_PAGE_ID,
        title: t("workspace.scripts.title"),
        content: <ScriptsPage scripts={scripts} actions={actions} />,
      },
      ...scripts.map((script) => ({
        id: scriptPageId(script.scriptName),
        title: script.scriptName,
        content: (
          <ScriptPage
            script={script}
            actions={actions}
            liveTerminalId={
              script.terminalId && liveTerminalIdSet.has(script.terminalId)
                ? script.terminalId
                : null
            }
            onViewTerminal={onViewTerminal}
            onOpenUrlInBrowserTab={onOpenUrlInBrowserTab}
            tunnels={tunnels}
          />
        ),
      })),
    ];
  }, [actions, liveTerminalIds, onOpenUrlInBrowserTab, onViewTerminal, scripts, t, tunnels]);

  return { trigger, pages, needsAttention: summary.tone === "unhealthy" };
}

/** The root row: ▶ in the colour of the whole set, and what is running as its value. */
function ScriptsMenuTrigger({ summary }: { summary: ScriptsSummary }): ReactElement {
  const { t } = useTranslation();
  const leading = useMemo(
    () => (
      <ThemedPlay
        size={ROW_ICON_SIZE}
        uniProps={scriptToneColorMapping(summary.tone)}
        {...playFillTransparent}
      />
    ),
    [summary.tone],
  );
  const [onlyRunning] = summary.running;
  const value =
    summary.running.length > 1
      ? t("workspace.scripts.states.runningCount", { count: summary.running.length })
      : onlyRunning;
  return (
    <DropdownMenuSubTrigger
      id={SCRIPTS_PAGE_ID}
      value={value}
      leading={leading}
      testID="workspace-header-scripts"
    >
      {t("workspace.scripts.title")}
    </DropdownMenuSubTrigger>
  );
}

function ScriptsPage({
  scripts,
  actions,
}: {
  scripts: WorkspaceDescriptor["scripts"];
  actions: WorkspaceScriptActions;
}): ReactElement {
  return (
    <>
      {scripts.map((script) =>
        script.lifecycle === "running" ? (
          <RunningScriptRow key={script.scriptName} script={script} />
        ) : (
          <StoppedScriptRow key={script.scriptName} script={script} actions={actions} />
        ),
      )}
    </>
  );
}

function RunningScriptRow({ script }: { script: WorkspaceScript }): ReactElement {
  const { t } = useTranslation();
  const leading = useMemo(() => <ScriptIcon script={script} size={ROW_ICON_SIZE} />, [script]);
  return (
    <DropdownMenuSubTrigger
      id={scriptPageId(script.scriptName)}
      value={t("workspace.scripts.states.running")}
      leading={leading}
      testID={`workspace-scripts-row-${script.scriptName}`}
    >
      {script.scriptName}
    </DropdownMenuSubTrigger>
  );
}

/** Pressing a stopped script runs it. Starting opens its terminal tab, so the sheet closes. */
function StoppedScriptRow({
  script,
  actions,
}: {
  script: WorkspaceScript;
  actions: WorkspaceScriptActions;
}): ReactElement {
  const { start } = actions;
  const handleSelect = useCallback(() => start(script.scriptName), [start, script.scriptName]);
  const exitCode = script.exitCode ?? null;
  const leading = useMemo(() => <ScriptIcon script={script} size={ROW_ICON_SIZE} />, [script]);
  const trailing = useMemo(
    () => (
      <View style={styles.trailing}>
        {exitCode === null ? null : <ExitCodeBadge code={exitCode} />}
        <ThemedPlay
          size={TRAILING_ICON_SIZE}
          uniProps={mutedColorMapping}
          {...playFillTransparent}
        />
      </View>
    ),
    [exitCode],
  );
  return (
    <DropdownMenuItem
      leading={leading}
      trailing={trailing}
      disabled={actions.isStartPending}
      onSelect={handleSelect}
      testID={`workspace-scripts-row-${script.scriptName}`}
    >
      {script.scriptName}
    </DropdownMenuItem>
  );
}

interface ScriptPageProps {
  script: WorkspaceScript;
  actions: WorkspaceScriptActions;
  liveTerminalId: string | null;
  onViewTerminal: (terminalId: string) => void;
  onOpenUrlInBrowserTab: (url: string) => void;
  tunnels: ServiceTunnels;
}

function ScriptPage(props: ScriptPageProps): ReactElement {
  return props.script.lifecycle === "running" ? (
    <RunningScriptPage {...props} />
  ) : (
    <StoppedScriptPage script={props.script} actions={props.actions} />
  );
}

/**
 * Rows that open something — the service, the terminal, the clipboard toast — close the sheet.
 * Stop and the URL choice stay: the page is where their result shows.
 */
function RunningScriptPage({
  script,
  actions,
  liveTerminalId,
  onViewTerminal,
  onOpenUrlInBrowserTab,
  tunnels,
}: ScriptPageProps): ReactElement {
  const { t } = useTranslation();
  const { scriptName } = script;
  const { selected, targets } = actions.resolveLinks(script);
  const { stop, restart, copyUrl, selectRoute } = actions;

  const handleOpenService = useCallback(() => {
    if (!selected) return;
    void openServiceUrl(selected.url, {
      openInApp: onOpenUrlInBrowserTab,
      serverId: actions.serverId,
    });
  }, [actions.serverId, selected, onOpenUrlInBrowserTab]);
  const handleViewTerminal = useCallback(() => {
    if (liveTerminalId) onViewTerminal(liveTerminalId);
  }, [liveTerminalId, onViewTerminal]);
  const handleCopyUrl = useCallback(() => {
    if (selected) copyUrl(selected);
  }, [selected, copyUrl]);
  const handleRestart = useCallback(() => restart(scriptName), [restart, scriptName]);
  const handleStop = useCallback(() => stop(scriptName), [stop, scriptName]);

  return (
    <>
      {selected ? (
        <DropdownMenuItem
          leading={OPEN_SERVICE_ICON}
          onSelect={handleOpenService}
          testID={`workspace-script-${scriptName}-open`}
        >
          {t("workspace.scripts.actions.openService")}
        </DropdownMenuItem>
      ) : null}
      {liveTerminalId ? (
        <DropdownMenuItem
          leading={VIEW_TERMINAL_ICON}
          onSelect={handleViewTerminal}
          testID={`workspace-script-${scriptName}-view`}
        >
          {t("workspace.scripts.actions.view")}
        </DropdownMenuItem>
      ) : null}
      {selected ? (
        <DropdownMenuItem
          leading={COPY_URL_ICON}
          description={selected.label}
          onSelect={handleCopyUrl}
          testID={`workspace-script-${scriptName}-copy`}
        >
          {t("workspace.scripts.actions.copyUrl")}
        </DropdownMenuItem>
      ) : null}
      <DropdownMenuItem
        leading={RESTART_ICON}
        disabled={actions.isStopPending}
        onSelect={handleRestart}
        testID={`workspace-script-${scriptName}-restart`}
      >
        {t("workspace.scripts.actions.restart")}
      </DropdownMenuItem>
      <DropdownMenuItem
        leading={STOP_ICON}
        disabled={actions.isStopPending}
        closeOnSelect={false}
        onSelect={handleStop}
        testID={`workspace-script-${scriptName}-stop`}
      >
        {t("workspace.scripts.actions.stop")}
      </DropdownMenuItem>
      <ServiceTunnelRows script={script} tunnels={tunnels} actions={actions} />
      {selected && targets.length > 1 ? (
        <>
          <DropdownMenuSeparator />
          {targets.map((target) => (
            <ServiceRouteOption
              key={target.kind}
              scriptName={scriptName}
              target={target}
              selected={target.kind === selected.kind}
              onSelect={selectRoute}
            />
          ))}
        </>
      ) : null}
    </>
  );
}

/**
 * Paseo #11490: a running service's public tunnel. Shows Copy/Stop for an open tunnel, otherwise one
 * Share row per available provider; nothing when no tunnel provider is turned on.
 */
function ServiceTunnelRows({
  script,
  tunnels,
  actions,
}: {
  script: WorkspaceScript;
  tunnels: ServiceTunnels;
  actions: WorkspaceScriptActions;
}): ReactElement | null {
  const { t } = useTranslation();
  const { scriptName } = script;
  const tunnel = script.tunnel ?? null;
  const tunnelUrl = tunnel?.url ?? null;
  const { copyUrl } = actions;
  const handleCopy = useCallback(() => {
    if (tunnelUrl) copyUrl({ kind: "direct", url: tunnelUrl, label: tunnelUrl });
  }, [copyUrl, tunnelUrl]);
  const handleStop = useCallback(() => tunnels.stopSharing(scriptName), [scriptName, tunnels]);
  if (script.type !== "service" || typeof script.port !== "number") return null;
  if (tunnel) {
    return (
      <>
        <DropdownMenuSeparator />
        {tunnelUrl ? (
          <DropdownMenuItem
            leading={COPY_URL_ICON}
            description={tunnelUrl}
            onSelect={handleCopy}
            testID={`workspace-script-${scriptName}-tunnel-copy`}
          >
            {t("workspace.scripts.tunnel.copyUrl")}
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem
          leading={STOP_ICON}
          description={tunnelUrl ? undefined : t("workspace.scripts.tunnel.connecting")}
          disabled={tunnels.isPending}
          closeOnSelect={false}
          onSelect={handleStop}
          testID={`workspace-script-${scriptName}-tunnel-stop`}
        >
          {t("workspace.scripts.tunnel.stop")}
        </DropdownMenuItem>
      </>
    );
  }
  if (tunnels.providers.length === 0) return null;
  return (
    <>
      <DropdownMenuSeparator />
      {tunnels.providers.map((provider) => (
        <ServiceTunnelShareRow
          key={provider.id}
          scriptName={scriptName}
          providerId={provider.id}
          label={provider.label}
          disabled={tunnels.isPending}
          onShare={tunnels.share}
        />
      ))}
    </>
  );
}

function ServiceTunnelShareRow({
  scriptName,
  providerId,
  label,
  disabled,
  onShare,
}: {
  scriptName: string;
  providerId: string;
  label: string;
  disabled: boolean;
  onShare: (scriptName: string, providerId: string) => void;
}): ReactElement {
  const { t } = useTranslation();
  const handleSelect = useCallback(
    () => onShare(scriptName, providerId),
    [onShare, providerId, scriptName],
  );
  return (
    <DropdownMenuItem
      leading={TUNNEL_ICON}
      description={label}
      disabled={disabled}
      closeOnSelect={false}
      onSelect={handleSelect}
      testID={`workspace-script-${scriptName}-tunnel-${providerId}`}
    >
      {t("workspace.scripts.tunnel.title")}
    </DropdownMenuItem>
  );
}

/** A pick-one URL route. Choosing one keeps the page open so the check moves under the thumb. */
function ServiceRouteOption({
  scriptName,
  target,
  selected,
  onSelect,
}: {
  scriptName: string;
  target: WorkspaceScriptLinkTarget;
  selected: boolean;
  onSelect: (kind: WorkspaceScriptLinkKind) => void;
}): ReactElement {
  const { t } = useTranslation();
  const handleSelect = useCallback(() => onSelect(target.kind), [onSelect, target.kind]);
  return (
    <DropdownMenuItem
      selected={selected}
      showSelectedCheck
      description={target.label}
      closeOnSelect={false}
      onSelect={handleSelect}
      testID={`workspace-script-${scriptName}-route-${target.kind}`}
    >
      {t(routeLabelKey(target.kind))}
    </DropdownMenuItem>
  );
}

function StoppedScriptPage({
  script,
  actions,
}: {
  script: WorkspaceScript;
  actions: WorkspaceScriptActions;
}): ReactElement {
  const { t } = useTranslation();
  const { start } = actions;
  const handleRun = useCallback(() => start(script.scriptName), [start, script.scriptName]);
  const exitCode = script.exitCode ?? null;
  const trailing = useMemo(
    () => (exitCode === null ? null : <ExitCodeBadge code={exitCode} />),
    [exitCode],
  );
  return (
    <DropdownMenuItem
      leading={RUN_ICON}
      trailing={trailing}
      disabled={actions.isStartPending}
      onSelect={handleRun}
      testID={`workspace-script-${script.scriptName}-run`}
    >
      {t("workspace.scripts.actions.run")}
    </DropdownMenuItem>
  );
}

const styles = StyleSheet.create((theme) => ({
  trailing: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[1.5],
  },
}));
