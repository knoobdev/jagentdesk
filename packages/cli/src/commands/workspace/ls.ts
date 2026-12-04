import type { Command } from "commander";
import { buildDaemonConnectionCommandError, connectToDaemon } from "../../utils/client.js";
import type { ListResult } from "../../output/index.js";
import { toWorkspaceRow, workspaceSchema, type WorkspaceRow } from "./shared.js";

export async function runLsCommand(
  options: { host?: string; includeBackground?: boolean },
  _command: Command,
): Promise<ListResult<WorkspaceRow>> {
  // Keep the connection diagnostics (auth code and remedy) instead of reporting every
  // failure as a daemon that is not running (Paseo #11676).
  const client = await connectToDaemon({ host: options.host }).catch((error: unknown) => {
    throw buildDaemonConnectionCommandError({ host: options.host, error });
  });
  try {
    const workspaces: WorkspaceRow[] = [];
    let cursor: string | undefined;
    do {
      const payload = await client.fetchWorkspaces({
        ...(options.includeBackground ? { includeBackground: true } : {}),
        page: { limit: 200, ...(cursor ? { cursor } : {}) },
      });
      workspaces.push(...payload.entries.map(toWorkspaceRow));
      cursor = payload.pageInfo.nextCursor ?? undefined;
    } while (cursor);
    return { type: "list", data: workspaces, schema: workspaceSchema };
  } finally {
    await client.close().catch(() => undefined);
  }
}
