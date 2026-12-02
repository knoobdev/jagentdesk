// Daemon home files for processes that manage a daemon without running one (desktop main, CLI).
// Keep daemon bootstrap and the WebSocket wire schemas out of this module's dependency tree;
// `exports.test.ts` guards it.
export { resolveJAgentDeskHome } from "./jagentdesk-home.js";
export { getOrCreateServerId } from "./server-id.js";
export { loadExistingRelayIdentity } from "./daemon-keypair.js";
export { parseRelayChallenge } from "@jagentdesk/relay/ownership";
