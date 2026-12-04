import type { QueuedProviderSwitch } from "@jagentdesk/protocol/messages";
import type { AgentProvider } from "./agent-sdk-types.js";
import {
  sendPreparedPromptToAgent,
  type PromptDispatchResult,
  type SendPromptToAgentParams,
} from "./agent-prompt.js";
import { ensureAgentLoaded } from "./agent-loading.js";

type QueuedSwitchDispatch = Omit<SendPromptToAgentParams, "source"> & {
  providerSwitch: QueuedProviderSwitch;
};

/**
 * A queued message that carries a provider switch (Paseo #11424). When its turn comes, the chat
 * moves to the target provider the way the model menu moves it (spec 40 §3: the target resumes
 * its own session or gets the handoff), then the message is the first prompt there. The switch
 * stays JAgentDesk's `switchAgentProvider`, so the "Switched to …" row and the carried context are
 * the same as a switch from the menu.
 */
export async function runQueuedProviderSwitch(
  dispatch: QueuedSwitchDispatch,
): Promise<PromptDispatchResult> {
  const { providerSwitch, ...send } = dispatch;
  await ensureAgentLoaded(send.agentId, {
    agentManager: send.agentManager,
    agentStorage: send.agentStorage,
    logger: send.logger,
  });
  // The batch waited for the turn to end, so nothing is running to interrupt.
  await send.agentManager.switchAgentProvider(
    send.agentId,
    providerSwitch.provider as AgentProvider,
    providerSwitch.model ?? null,
  );
  return sendPreparedPromptToAgent({
    ...send,
    sessionMode: providerSwitch.modeId ?? send.sessionMode,
  });
}
