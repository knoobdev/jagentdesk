import type { AgentCreateConfigUnattendedInput } from "../agent-sdk-types.js";
import { isDefaultAgentCreateConfigUnattended } from "../create-agent-mode.js";

// Lives outside codex-app-server-agent.ts so the lazy codex surface (provider-clients.ts) can
// classify modes without loading the client class.
export function isCodexCreateConfigUnattended(input: AgentCreateConfigUnattendedInput): boolean {
  return (
    isDefaultAgentCreateConfigUnattended(input) ||
    input.config.providerOptions?.approval_policy === "never" ||
    input.config.providerOptions?.sandbox_mode === "danger-full-access"
  );
}
