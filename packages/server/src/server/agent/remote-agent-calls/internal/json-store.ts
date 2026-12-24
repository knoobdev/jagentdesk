import { chmod, open, readFile, rename, rm } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { Logger } from "pino";
import { z } from "zod";
import { RemoteAgentCallSchema } from "@jagentdesk/protocol/hosts";
import type { RemoteAgentCallRecord, RemoteAgentCallStore } from "../index.js";

const recordSchema = RemoteAgentCallSchema.extend({ callerAgentId: z.string().min(1) });

/**
 * `$JAGENTDESK_HOME/remote-agent-calls.json` (spec 16 §2.2): `0600`, replaced atomically. The file
 * only says what the chat shows, so a damaged one never stops the daemon: readable records are kept
 * and the rest is reported through `logger`.
 */
export function createJsonRemoteAgentCallStore(
  jagentdeskHome: string,
  logger: Pick<Logger, "warn">,
): RemoteAgentCallStore {
  const file = join(jagentdeskHome, "remote-agent-calls.json");
  return {
    async load() {
      let rows: unknown;
      try {
        rows = JSON.parse(await readFile(file, "utf8"));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT")
          logger.warn({ err: error, file }, "Could not read remote agent calls; starting empty");
        return [];
      }
      const records = (Array.isArray(rows) ? rows : []).flatMap((row) => {
        const parsed = recordSchema.safeParse(row);
        return parsed.success ? [parsed.data] : [];
      });
      const dropped = Array.isArray(rows) ? rows.length - records.length : 1;
      if (dropped) logger.warn({ file, dropped }, "Dropped unreadable remote agent calls");
      return records;
    },
    async save(records: RemoteAgentCallRecord[]) {
      const temp = join(jagentdeskHome, `.remote-agent-calls-${randomUUID()}.tmp`);
      try {
        const handle = await open(temp, "wx", 0o600);
        try {
          await handle.writeFile(JSON.stringify(records));
          await handle.sync();
        } finally {
          await handle.close();
        }
        await rename(temp, file);
        if (process.platform !== "win32") await chmod(file, 0o600);
      } finally {
        await rm(temp, { force: true });
      }
    },
  };
}
