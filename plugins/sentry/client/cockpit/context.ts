import type { ResolvedRange, TimeRange } from "./model";

/** The connection as the cockpit needs it (docs/sentry.md holds the full record). */
export interface CockpitConnection {
  id: string;
  name: string;
  url: string;
  organization: string;
  organizationName: string;
  /** "Can triage": the token has `event:write` and the member role allows edits. */
  canTriage: boolean;
  status: string;
  lastError: string | null;
}

/** What every cockpit section reads: host, connection, page filters and layout. */
export interface CockpitContext {
  serverId: string;
  connection: CockpitConnection;
  /** Sent on every request so a later Default change does not swap data under the view. */
  connectionId: string;
  organization: string;
  /** Project ids from the top bar; empty → all the connection can read. */
  projects: readonly string[];
  environment: string | null;
  range: ResolvedRange;
  timeRange: TimeRange;
  compact: boolean;
  /** The screen is visible. */
  focused: boolean;
}
