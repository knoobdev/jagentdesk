// Server status → the shared status-dot buckets (spec 46.6: "dot colored by the theme's status
// tokens"), so a server's dot matches agent dots everywhere else.
export type McpStatusBucket = "attention" | "needs_input" | "failed" | "running" | "done";

export function mcpStatusBucket(status: string): McpStatusBucket {
  switch (status) {
    case "ready":
      return "attention";
    case "needs_sign_in":
      return "needs_input";
    case "error":
      return "failed";
    case "starting":
      return "running";
    default:
      return "done";
  }
}

const KNOWN_STATUSES = new Set(["ready", "needs_sign_in", "starting", "error", "stopped"]);

/** i18n key of a status; a value a newer daemon added reads as "Stopped". */
export function mcpStatusKey(status: string): string {
  return `mcpManager.status.${KNOWN_STATUSES.has(status) ? status : "stopped"}`;
}

const PILL_PRIORITY: McpStatusBucket[] = ["needs_input", "failed", "running"];

/** The pill's one mark: the state that needs the user first, none when every server is fine. */
export function mcpPillBucket(statuses: readonly string[]): McpStatusBucket | null {
  const buckets = new Set(statuses.map(mcpStatusBucket));
  return PILL_PRIORITY.find((bucket) => buckets.has(bucket)) ?? null;
}
