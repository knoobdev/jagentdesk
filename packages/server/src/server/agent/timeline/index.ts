import type { DaemonDatabase } from "../../daemon-database/index.js";
import { AgentTimeline } from "./internal/agent-timeline.js";
import { SqliteTimelineBackend } from "./internal/sqlite-backend.js";

export {
  AgentTimeline,
  UnknownTimelineError,
  type TimelineChild,
  type TimelineCommit,
  type TimelineEntry,
  type TimelineHead,
  type TimelineProjectedSnapshot,
  type ProviderHistoryPlan,
  type TimelineRetention,
  type TimelineScope,
  type TimelineSeed,
  type TimelineSnapshotSource,
} from "./internal/agent-timeline.js";
export { timelineProviderImportSchema, timelineSchema } from "./internal/sqlite-backend.js";

/**
 * The daemon's timeline, stored in the daemon database. Open the database with `timelineSchema`
 * and then `timelineProviderImportSchema`.
 */
export function createStoredAgentTimeline(database: DaemonDatabase): AgentTimeline {
  return new AgentTimeline(new SqliteTimelineBackend(database));
}
