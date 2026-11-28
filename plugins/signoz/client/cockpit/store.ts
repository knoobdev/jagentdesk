import { useCallback, useMemo } from "react";
import { create } from "zustand";
import type { RangePreset, SignozSection, TimeRange } from "./model";

// The cockpit's view state per host: the left column (connection, section, time range) and the
// main pane (which entity is open) share it, so the sidebar and the screen stay in step.

export interface ExceptionRef {
  groupId: string;
  timestampNs: string;
}

export interface CockpitView {
  /** null → the host's Default connection. */
  connectionId: string | null;
  section: SignozSection;
  range: TimeRange;
  /** Auto refresh interval; 0 is off. */
  refreshMs: number;
  /** Presets resolve against this minute; a refresh moves it. */
  anchor_ms: number;
  service: string | null;
  traceId: string | null;
  dashboardId: string | null;
  exception: ExceptionRef | null;
  alertRuleId: string | null;
  /** Logs opened from elsewhere (a trace, an exception) start with this filter. */
  logsFilter: string | null;
}

const DEFAULT_VIEW: Omit<CockpitView, "anchor_ms"> = {
  connectionId: null,
  section: "services",
  range: { kind: "preset", preset: "1h" },
  refreshMs: 0,
  service: null,
  traceId: null,
  dashboardId: null,
  exception: null,
  alertRuleId: null,
  logsFilter: null,
};

const NO_DETAIL = {
  service: null,
  traceId: null,
  dashboardId: null,
  exception: null,
  alertRuleId: null,
} as const;

interface CockpitStore {
  views: Record<string, CockpitView>;
  patch: (serverId: string, patch: Partial<CockpitView>) => void;
}

export const useSignozCockpitStore = create<CockpitStore>()((set) => ({
  views: {},
  patch: (serverId, patch) =>
    set((state) => ({
      views: { ...state.views, [serverId]: { ...readView(state.views, serverId), ...patch } },
    })),
}));

function readView(views: Record<string, CockpitView>, serverId: string): CockpitView {
  return views[serverId] ?? { ...DEFAULT_VIEW, anchor_ms: Date.now() };
}

const fallbackViews = new Map<string, CockpitView>();

/** One stable default per host until the first patch, so selectors don't loop. */
function fallbackView(serverId: string): CockpitView {
  let view = fallbackViews.get(serverId);
  if (!view) {
    view = { ...DEFAULT_VIEW, anchor_ms: Date.now() };
    fallbackViews.set(serverId, view);
  }
  return view;
}

export function useCockpitView(serverId: string): CockpitView {
  return useSignozCockpitStore((state) => state.views[serverId] ?? fallbackView(serverId));
}

export function patchView(serverId: string, patch: Partial<CockpitView>): void {
  const store = useSignozCockpitStore.getState();
  if (!store.views[serverId]) store.patch(serverId, fallbackView(serverId));
  store.patch(serverId, patch);
}

export interface CockpitActions {
  openSection: (section: SignozSection) => void;
  setConnection: (connectionId: string) => void;
  setPreset: (preset: RangePreset) => void;
  setCustomRange: (start_ms: number, end_ms: number) => void;
  setRefreshMs: (ms: number) => void;
  refresh: () => void;
  openService: (service: string | null) => void;
  openTrace: (traceId: string | null) => void;
  openDashboard: (dashboardId: string | null) => void;
  openException: (exception: ExceptionRef | null) => void;
  openAlertRule: (ruleId: string | null) => void;
  openLogs: (filter: string) => void;
}

export function useCockpitActions(serverId: string): CockpitActions {
  const openSection = useCallback(
    (section: SignozSection) => patchView(serverId, { section, ...NO_DETAIL }),
    [serverId],
  );
  const setConnection = useCallback(
    (connectionId: string) => patchView(serverId, { connectionId, ...NO_DETAIL }),
    [serverId],
  );
  const setPreset = useCallback(
    (preset: RangePreset) =>
      patchView(serverId, { range: { kind: "preset", preset }, anchor_ms: Date.now() }),
    [serverId],
  );
  const setCustomRange = useCallback(
    (start_ms: number, end_ms: number) =>
      patchView(serverId, { range: { kind: "custom", start_ms, end_ms }, anchor_ms: Date.now() }),
    [serverId],
  );
  const setRefreshMs = useCallback(
    (refreshMs: number) => patchView(serverId, { refreshMs }),
    [serverId],
  );
  const refresh = useCallback(() => patchView(serverId, { anchor_ms: Date.now() }), [serverId]);
  const openService = useCallback(
    (service: string | null) => patchView(serverId, { section: "services", ...NO_DETAIL, service }),
    [serverId],
  );
  const openTrace = useCallback(
    (traceId: string | null) => patchView(serverId, { section: "traces", ...NO_DETAIL, traceId }),
    [serverId],
  );
  const openDashboard = useCallback(
    (dashboardId: string | null) =>
      patchView(serverId, { section: "dashboards", ...NO_DETAIL, dashboardId }),
    [serverId],
  );
  const openException = useCallback(
    (exception: ExceptionRef | null) =>
      patchView(serverId, { section: "exceptions", ...NO_DETAIL, exception }),
    [serverId],
  );
  const openAlertRule = useCallback(
    (alertRuleId: string | null) =>
      patchView(serverId, { section: "alerts", ...NO_DETAIL, alertRuleId }),
    [serverId],
  );
  const openLogs = useCallback(
    (logsFilter: string) => patchView(serverId, { section: "logs", ...NO_DETAIL, logsFilter }),
    [serverId],
  );
  return useMemo(
    () => ({
      openSection,
      setConnection,
      setPreset,
      setCustomRange,
      setRefreshMs,
      refresh,
      openService,
      openTrace,
      openDashboard,
      openException,
      openAlertRule,
      openLogs,
    }),
    [
      openSection,
      setConnection,
      setPreset,
      setCustomRange,
      setRefreshMs,
      refresh,
      openService,
      openTrace,
      openDashboard,
      openException,
      openAlertRule,
      openLogs,
    ],
  );
}
