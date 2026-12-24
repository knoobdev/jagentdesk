import { chmod, open, readFile, rename, rm } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { z } from "zod";
import { RemoteAgentCallSchema } from "@jagentdesk/protocol/hosts";
import type { RemoteAgentCallRecord, RemoteAgentCallStore } from "../index.js";

const recordsSchema = z.array(RemoteAgentCallSchema.extend({ callerAgentId: z.string().min(1) }));

/** `$JAGENTDESK_HOME/remote-agent-calls.json` (spec 16 §2.2): `0600`, replaced atomically. */
export function createJsonRemoteAgentCallStore(jagentdeskHome: string): RemoteAgentCallStore {
  const file = join(jagentdeskHome, "remote-agent-calls.json");
  return {
    async load() {
      try {
        return recordsSchema.parse(JSON.parse(await readFile(file, "utf8")));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
        throw error;
      }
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
