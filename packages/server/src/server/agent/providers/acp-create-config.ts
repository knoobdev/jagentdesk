import type {
  AgentCreateConfigUnattendedInput,
  ResolveAgentCreateConfigInput,
  ResolveAgentCreateConfigResult,
} from "../agent-sdk-types.js";
import {
  isDefaultAgentCreateConfigUnattended,
  resolveDefaultAgentCreateConfig,
} from "../create-agent-mode.js";

// Its own module so the provider registry answers create-config questions for an ACP provider
// without loading the ACP client (spec 47.1: provider classes load on first use).
export const ACP_AUTO_ACCEPT_FEATURE_ID = "auto_accept";

export function resolveACPCreateConfig(
  input: ResolveAgentCreateConfigInput,
): ResolveAgentCreateConfigResult {
  const isUnattendedCreate = input.unattended || input.parent?.isUnattended === true;
  const providerOptions =
    isUnattendedCreate && input.providerOptions?.[ACP_AUTO_ACCEPT_FEATURE_ID] === undefined
      ? { ...input.providerOptions, [ACP_AUTO_ACCEPT_FEATURE_ID]: true }
      : input.providerOptions;

  if (
    input.requestedMode === undefined &&
    isUnattendedCreate &&
    input.parent !== null &&
    input.parent.provider !== input.provider
  ) {
    return { modeId: undefined, providerOptions };
  }

  return resolveDefaultAgentCreateConfig({ ...input, providerOptions });
}

export function isACPCreateConfigUnattended(input: AgentCreateConfigUnattendedInput): boolean {
  return (
    isDefaultAgentCreateConfigUnattended(input) ||
    input.config.providerOptions?.[ACP_AUTO_ACCEPT_FEATURE_ID] === true
  );
}
