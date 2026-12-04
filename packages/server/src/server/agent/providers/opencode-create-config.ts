import type { ProviderOptions } from "@jagentdesk/protocol/agent-types";
import type {
  ResolveAgentCreateConfigInput,
  ResolveAgentCreateConfigResult,
} from "../agent-sdk-types.js";
import {
  isDefaultAgentCreateConfigUnattended,
  resolveDefaultAgentCreateConfig,
} from "../create-agent-mode.js";

// Its own module so the provider registry answers create-config questions for OpenCode without
// loading the OpenCode client (spec 47.1: provider classes load on first use).
export const OPENCODE_BUILD_MODE_ID = "build";

export const OPENCODE_LEGACY_FULL_ACCESS_MODE_ID = "full-access";

export const OPENCODE_AUTO_ACCEPT_FEATURE_ID = "auto_accept";

export function withOpenCodeAutoAccept(
  providerOptions: ProviderOptions | undefined,
  enabled: boolean,
): ProviderOptions {
  return {
    ...providerOptions,
    [OPENCODE_AUTO_ACCEPT_FEATURE_ID]: enabled,
  };
}

export function resolveOpenCodeCreateConfig(
  input: ResolveAgentCreateConfigInput,
): ResolveAgentCreateConfigResult {
  const legacyFullAccess = input.requestedMode === OPENCODE_LEGACY_FULL_ACCESS_MODE_ID;
  const parent = input.parent;
  const isUnattendedCreate = input.unattended || parent?.isUnattended === true;
  const inheritsUnattended = input.requestedMode === undefined && isUnattendedCreate;
  const inheritedOpenCodeMode =
    inheritsUnattended && parent?.provider === input.provider
      ? (parent.modeId ?? undefined)
      : undefined;
  const requestedMode = legacyFullAccess
    ? OPENCODE_BUILD_MODE_ID
    : (input.requestedMode ?? inheritedOpenCodeMode);
  const providerOptions =
    legacyFullAccess ||
    (isUnattendedCreate && input.providerOptions?.[OPENCODE_AUTO_ACCEPT_FEATURE_ID] === undefined)
      ? withOpenCodeAutoAccept(input.providerOptions, true)
      : input.providerOptions;

  if (inheritsUnattended && requestedMode === undefined) {
    // Unattendedness for OpenCode is carried by auto_accept (set above), not
    // by any particular agent. Leave the mode unset so OpenCode uses its own
    // default agent — `build` may not exist in the user's OpenCode config.
    return { modeId: undefined, providerOptions };
  }

  const resolved = resolveDefaultAgentCreateConfig({
    ...input,
    requestedMode,
    providerOptions,
  });
  return { ...resolved, providerOptions };
}

export function isOpenCodeCreateConfigUnattended(
  input: Parameters<typeof isDefaultAgentCreateConfigUnattended>[0],
): boolean {
  return (
    isDefaultAgentCreateConfigUnattended(input) ||
    input.config.providerOptions?.[OPENCODE_AUTO_ACCEPT_FEATURE_ID] === true
  );
}
