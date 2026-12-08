import { execFileSync } from "node:child_process";
import {
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { expect, test } from "vitest";
import { DaemonClient } from "../test-utils/daemon-client.js";
import { createTestJAgentDeskDaemon } from "../test-utils/jagentdesk-daemon.js";
import { resolveDaemonVersion } from "../daemon-version.js";

test("a plugin update that cannot save its source keeps the previous plugin running", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "jagentdesk-managed-update-"));
  const repository = path.join(root, "repository");
  try {
    await mkdir(repository);
    const git = (...args: string[]) =>
      execFileSync(
        "git",
        ["-c", "user.name=JAgentDesk Tests", "-c", "user.email=jagentdesk@example.test", ...args],
        {
          cwd: repository,
          encoding: "utf8",
        },
      ).trim();
    git("init", "-q", "-b", "main");
    const id = "managed-update-test";
    await writeFile(
      path.join(repository, "jagentdesk-plugin.json"),
      JSON.stringify({
        id,
        requirements: { jagentdesk: `>=${resolveDaemonVersion(import.meta.url)}` },
      }),
    );
    await writeFile(
      path.join(repository, "index.server.ts"),
      "export default function contribute() { return () => {}; }",
    );
    const clientEntry = path.join(repository, "index.client.ts");
    await writeFile(
      clientEntry,
      'export default function contribute() { return () => "before-update"; }',
    );
    git("add", ".");
    git("commit", "-qm", "Initial plugin");
    const daemon = await createTestJAgentDeskDaemon({
      mcpEnabled: false,
      pluginsEnabled: true,
      jagentdeskHomeRoot: path.join(root, "daemon"),
    });
    const client = new DaemonClient({ url: `ws://127.0.0.1:${daemon.port}/ws` });
    try {
      await client.connect();
      const installed = await client.installSourcePlugin(pathToFileURL(repository).href);
      const readBundle = async () =>
        (await client.getPluginCatalog()).find((plugin) => plugin.id === id)?.clientBundle;
      const previousBundle = await readBundle();
      expect(previousBundle).toContain("before-update");

      await writeFile(
        clientEntry,
        'export default function contribute() { return () => "after-update"; }',
      );
      git("add", ".");
      git("commit", "-qm", "Update plugin");
      const [preview] = await client.previewPluginUpdates({
        pluginId: id,
        target: { kind: "git", ref: git("rev-parse", "HEAD") },
      });
      const proposal = preview?.proposal;
      if (!proposal) throw new Error(`Missing update proposal: ${JSON.stringify(preview)}`);

      // JAgentDesk's sessions read config.json, so it stays readable: a symlink into a read-only
      // folder fails only the save (the atomic write's temporary file lands next to the target).
      const config = path.join(daemon.jagentdeskHome, "config.json");
      const backup = path.join(daemon.jagentdeskHome, "config.before-update.json");
      const readOnly = path.join(root, "read-only-config");
      await mkdir(readOnly);
      await copyFile(config, path.join(readOnly, "config.json"));
      await chmod(readOnly, 0o555);
      await rename(config, backup);
      try {
        await symlink(path.join(readOnly, "config.json"), config);
        expect(await client.applyPluginUpdates([proposal])).toMatchObject([
          {
            id,
            outcome: "error",
            error: expect.stringMatching(/EACCES|permission denied/i),
          },
        ]);
        expect(await client.listPlugins()).toContainEqual(
          expect.objectContaining({ id, path: installed.path, status: "running" }),
        );
        expect(await readBundle()).toBe(previousBundle);
        expect(await readdir(path.join(daemon.jagentdeskHome, "plugins", id))).toEqual([
          path.basename(path.dirname(installed.path)),
        ]);
      } finally {
        await rm(config, { force: true });
        await rename(backup, config);
        await chmod(readOnly, 0o755);
      }

      expect(await client.applyPluginUpdates([proposal])).toMatchObject([
        { id, outcome: "updated" },
      ]);
      expect(await readBundle()).toContain("after-update");
    } finally {
      await client.close();
      await daemon.close();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 60_000);
