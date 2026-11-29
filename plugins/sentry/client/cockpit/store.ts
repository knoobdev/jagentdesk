import { useCallback, useMemo } from "react";
import { create } from "zustand";
import type { IssueSort, IssueTab, RangePreset, SentrySection, TimeRange } from "./model";

// The cockpit's view state per host. The left column (connection, section), the
// page top bar (projects, environment, time range — the only copy of them) and the main pane
// (which entity is open) share it.

export interface IssueRef {
  issueId: string;
  /** null → the latest event. */
  eventId: string | null;
}

export interface CockpitView {
  /** null → the host's Default connection. */
  connectionId: string | null;
  section: SentrySection;
  /** Project ids; empty → "My Projects" (all the connection can read). */
  projects: readonly string[];
  /** null → all environments. */
  environment: string | null;
  range: TimeRange;
  /** Presets resolve against this minute; a refresh moves it. */
  anchor_ms: number;
  issueTab: IssueTab;
  issueQuery: string;
  issueSort: IssueSort;
  issue: IssueRef | null;
  traceId: string | null;
  release: string | null;
  alertRuleId: string | null;
  monitorSlug: string | null;
  dashboardId: string | null;
}

const DEFAULT_VIEW: Omit<CockpitView, "anchor_ms"> = {
  connectionId: null,
  section: "issues",
  projects: [],
  environment: null,
  range: { kind: "preset", preset: "14d" },
  issueTab: "unresolved",
  issueQuery: "",
  issueSort: "recommended",
  issue: null,
  traceId: null,
  release: null,
  alertRuleId: null,
  monitorSlug: null,
  dashboardId: null,
};

const NO_DETAIL = {
  issue: null,
  traceId: null,
  release: null,
  alertRuleId: null,
  monitorSlug: null,
  dashboardId: null,
} as const;

interface CockpitStore {
  views: Record<string, CockpitView>;
  patch: (serverId: string, patch: Partial<CockpitView>) => void;
}

export const useSentryCockpitStore = create<CockpitStore>()((set) => ({
  views: {},
  patch: (serverId, patch) =>
    set((state) => ({
      views: { ...state.views, [serverId]: { ...readView(state.views, serverId), ...patch } },
    })),
}));

function readView(views: Record<string, CockpitView>, serverId: string): CockpitView {
  return views[serverId] ?? fallbackView(serverId);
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
  return useSentryCockpitStore((state) => state.views[serverId] ?? fallbackView(serverId));
}

export function patchView(serverId: string, patch: Partial<CockpitView>): void {
  useSentryCockpitStore.getState().patch(serverId, patch);
}

export interface CockpitActions {
  openSection: (section: SentrySection) => void;
  setConnection: (connectionId: string) => void;
  setProjects: (projects: readonly string[]) => void;
  setEnvironment: (environment: string | null) => void;
  setPreset: (preset: RangePreset) => void;
  setCustomRange: (start_ms: number, end_ms: number) => void;
  refresh: () => void;
  setIssueTab: (tab: IssueTab) => void;
  setIssueQuery: (query: string) => void;
  setIssueSort: (sort: IssueSort) => void;
  openIssue: (issue: IssueRef | null) => void;
  openTrace: (traceId: string | null) => void;
  openRelease: (version: string | null) => void;
  openAlertRule: (ruleId: string | null) => void;
  openMonitor: (slug: string | null) => void;
  openDashboard: (dashboardId: string | null) => void;
}

export function useCockpitActions(serverId: string): CockpitActions {
  const patch = useCallback((next: Partial<CockpitView>) => patchView(serverId, next), [serverId]);
  return useMemo<CockpitActions>(
    () => ({
      openSection: (section) => patch({ section, ...NO_DETAIL }),
      setConnection: (connectionId) =>
        patch({ connectionId, projects: [], environment: null, ...NO_DETAIL }),
      setProjects: (projects) => patch({ projects }),
      setEnvironment: (environment) => patch({ environment }),
      setPreset: (preset) => patch({ range: { kind: "preset", preset }, anchor_ms: Date.now() }),
      setCustomRange: (start_ms, end_ms) =>
        patch({ range: { kind: "custom", start_ms, end_ms }, anchor_ms: Date.now() }),
      refresh: () => patch({ anchor_ms: Date.now() }),
      setIssueTab: (issueTab) => patch({ issueTab }),
      setIssueQuery: (issueQuery) => patch({ issueQuery }),
      setIssueSort: (issueSort) => patch({ issueSort }),
      openIssue: (issue) => patch({ section: "issues", ...NO_DETAIL, issue }),
      openTrace: (traceId) => patch({ section: "traces", ...NO_DETAIL, traceId }),
      openRelease: (release) => patch({ section: "releases", ...NO_DETAIL, release }),
      openAlertRule: (alertRuleId) => patch({ section: "alerts", ...NO_DETAIL, alertRuleId }),
      openMonitor: (monitorSlug) => patch({ section: "crons", ...NO_DETAIL, monitorSlug }),
      openDashboard: (dashboardId) => patch({ section: "dashboards", ...NO_DETAIL, dashboardId }),
    }),
    [patch],
  );
}
