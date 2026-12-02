import module from "node:module";

// The daemon reads messages from other daemons only on its own links: the in-process plugin
// workers and connected hosts, both low traffic. The zod-aot validator their DaemonClient imports
// is 23 MB of source, ~26 MB of heap and ~0.8 s to load, so the daemon process resolves it to the
// zod validator Android and iOS ship instead (ws-outbound-zod-validators.ts).
//
// The daemon entry installs it before it starts. Hooks only see modules resolved after they are
// registered, which is why the daemon loads @jagentdesk/client with dynamic imports
// (host-client-runtime.ts, plugins/runtime.ts). Without `registerHooks` (Node < 22.15) the
// generated validator loads as before. Only the built daemon swaps; tsx dev runs keep it.

const GENERATED_VALIDATOR = /\/generated\/validation\/ws-outbound\.aot\.js$/;
const zodValidatorUrl = new URL("./ws-outbound-zod-validators.js", import.meta.url).href;

type RegisterHooks = (hooks: {
  resolve: (
    specifier: string,
    context: unknown,
    nextResolve: (specifier: string, context: unknown) => { url: string },
  ) => { url: string; shortCircuit?: boolean };
}) => unknown;

const registerHooks = (module as unknown as { registerHooks?: RegisterHooks }).registerHooks;

export function installOutboundValidatorSwap(): void {
  if (typeof registerHooks !== "function" || !import.meta.url.endsWith(".js")) return;
  registerHooks({
    resolve(specifier, context, nextResolve) {
      const resolved = nextResolve(specifier, context);
      if (GENERATED_VALIDATOR.test(resolved.url)) {
        return { ...resolved, url: zodValidatorUrl, shortCircuit: true };
      }
      return resolved;
    },
  });
}
