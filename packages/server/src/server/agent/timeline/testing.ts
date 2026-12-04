import { onTestFinished } from "vitest";
import { createTestLogger } from "../../../test-utils/test-logger.js";
import { nextTestDatabasePath } from "../../test-utils/test-database-path.js";
import { openDaemonDatabase, type DaemonDatabase } from "../../daemon-database/index.js";
import type { ProjectedTimelineRow } from "../timeline-projection.js";
import type { AgentTimelineBackend, TimelineScope } from "./internal/backend.js";
import { MemoryTimelineBackend } from "./internal/memory-backend.js";
import {
  SqliteTimelineBackend,
  timelineProviderImportSchema,
  timelineSchema,
} from "./internal/sqlite-backend.js";

/**
 * Testing entry point of the timeline module. Production code imports `./index.js`.
 */

/** A backend tests can also ask for the rows rewinds retired, which stay stored. */
export interface InspectableTimelineBackend extends AgentTimelineBackend {
  retiredRows(scope: TimelineScope): ProjectedTimelineRow[];
}

/** The backends the timeline contract tests run against. Every production backend is listed. */
export const TIMELINE_CONTRACT_BACKENDS: ReadonlyArray<{
  name: string;
  create: () => InspectableTimelineBackend;
}> = [
  { name: "memory", create: () => new MemoryTimelineBackend() },
  { name: "sqlite", create: () => new SqliteTimelineBackend(openTestTimelineDatabase()) },
];

/**
 * Opens a fresh file-backed timeline database, closed when the calling test finishes, in a
 * directory removed when the process exits. Pass the path of an earlier database to reopen it, as
 * a daemon restart does.
 */
export function openTestTimelineDatabase(file?: string): DaemonDatabase {
  const database = openDaemonDatabase({
    path: file ?? nextTestDatabasePath(),
    modules: [timelineSchema, timelineProviderImportSchema],
    logger: createTestLogger(),
  });
  onTestFinished(() => database.close());
  return database;
}
