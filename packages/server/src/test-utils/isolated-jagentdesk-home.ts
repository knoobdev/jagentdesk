import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll } from "vitest";

export function isolateJAgentDeskHome(): void {
  let previousHome: string | undefined;
  let home: string | undefined;

  beforeAll(async () => {
    previousHome = process.env.JAGENTDESK_HOME;
    home = await mkdtemp(path.join(tmpdir(), "jagentdesk-test-home-"));
    process.env.JAGENTDESK_HOME = home;
  });

  afterAll(async () => {
    if (previousHome === undefined) {
      delete process.env.JAGENTDESK_HOME;
    } else {
      process.env.JAGENTDESK_HOME = previousHome;
    }
    if (home) {
      await rm(home, { recursive: true, force: true, maxRetries: 3 });
    }
  });
}
