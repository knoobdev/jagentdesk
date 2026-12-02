import { Command } from "commander";
import { createHooksCommand } from "./commands/hooks.js";
import { resolveCliVersion } from "./version.js";

/**
 * Invocations answered without loading the command tree. The full CLI loads the daemon client
 * and its wire validators (tens of MB of modules); `--version` needs none of it, and `hooks` runs
 * on every hook event of every agent (`$JAGENTDESK_HOOK_CLI hooks …`) and only posts to the
 * daemon with `fetch`. Keep this module's imports free of `@jagentdesk/client`; the server's
 * `exports.test.ts` guards it.
 *
 * Returns the exit code, or null when the full CLI has to handle the invocation.
 */
export async function runFastPath(argv: readonly string[]): Promise<number | null> {
  if (argv.length === 1 && (argv[0] === "-v" || argv[0] === "--version")) {
    process.stdout.write(`${resolveCliVersion()}\n`);
    return 0;
  }
  if (argv[0] === "hooks") {
    const program = new Command("jagentdesk").addCommand(createHooksCommand());
    await program.parseAsync([...argv], { from: "user" });
    return typeof process.exitCode === "number" ? process.exitCode : 0;
  }
  return null;
}
