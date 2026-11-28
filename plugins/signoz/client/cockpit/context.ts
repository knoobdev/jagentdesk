import type { SignozConnection } from "@jagentdesk/protocol/signoz/rpc-schemas";
import type { ResolvedRange } from "./model";

/** What every cockpit section reads: host, connection, window and layout. */
export interface CockpitContext {
  serverId: string;
  connection: SignozConnection;
  /** Sent on every request so a later Default change does not swap data under the view. */
  connectionId: string;
  range: ResolvedRange;
  /** "Last 1h" — for drafts and captions. */
  rangeLabel: string;
  step_s: number;
  compact: boolean;
  /** The screen is visible: live tails and auto refresh pause otherwise. */
  focused: boolean;
}
