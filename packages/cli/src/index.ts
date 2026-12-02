import { runFastPath } from "./fast-path.js";

const argv = process.argv.slice(2);
const fastExitCode = await runFastPath(argv);
if (fastExitCode !== null) {
  process.exitCode = fastExitCode;
} else {
  const { runCli } = await import("./run.js");
  process.exitCode = await runCli(argv, {
    nodeArgv: [process.argv[0] ?? "node", process.argv[1] ?? "jagentdesk"],
  });
}
