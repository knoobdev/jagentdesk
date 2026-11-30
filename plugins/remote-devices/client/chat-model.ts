import { MAX_EXPLICIT_AGENT_TITLE_CHARS } from "@jagentdesk/protocol/agent-title-limits";
import { osLine } from "./model";
import type { RemoteDeviceView } from "./types";

// The device page's agent chat (ADR-0074 §3, spec 45.2): the device's own agent and the device
// context each message carries. Pure, so the view stays thin and the rules are unit-tested.

/** Label value = the device key; marks the agent the device page created for that device. */
export const DEVICE_AGENT_LABEL = "jagentdesk.remote-device.key";

type DeviceFacts = Pick<RemoteDeviceView, "key" | "name" | "platform" | "osVersion" | "model">;

export interface ChatAgentLike {
  id: string;
  title: string | null;
  archivedAt?: Date | null;
  lastActivityAt: Date;
  labels?: Readonly<Record<string, string>> | null;
}

/** `"{{device}} agent"`, cut to the explicit title limit. */
export function deviceAgentTitle(device: Pick<RemoteDeviceView, "name">): string {
  return `${device.name} agent`.slice(0, MAX_EXPLICIT_AGENT_TITLE_CHARS);
}

/** One line naming the device so the agent drives the right machine with `device_*`. */
export function deviceContextLine(device: DeviceFacts): string {
  return `[Device: "${device.name}" · id ${device.key} · ${osLine(device)} — use the device_* tools with device "${device.key}"]`;
}

/** Title of the hidden attachment that carries [deviceContextLine]. */
export const DEVICE_CONTEXT_TITLE = "Device";

/**
 * The device context as a text attachment: the agent receives it with every message, the user's
 * bubble shows only what they typed (the daemon keeps attachment text out of the bubble). It goes
 * after the text, so a slash command still leads the turn.
 */
export function deviceContextAttachment(device: DeviceFacts): {
  type: "text";
  mimeType: "text/plain";
  title: string;
  text: string;
} {
  return {
    type: "text",
    mimeType: "text/plain",
    title: DEVICE_CONTEXT_TITLE,
    text: deviceContextLine(device),
  };
}

/** The system prompt of the device's own agent. */
export function deviceAgentSystemPrompt(device: DeviceFacts): string {
  return [
    `You are the agent of the device "${device.name}" (id ${device.key}, ${osLine(device)}), opened from its page in JAgentDesk.`,
    `Drive it with the device_* tools of the 'jagentdesk' MCP server and always pass device "${device.key}":`,
    "device_screenshot to look, then device_click / device_type / device_key / device_scroll (desktop) or",
    "device_tap / device_swipe (phone) with coordinates of your last screenshot, device_open for apps and URLs,",
    "device_ui_tree and device_tap_element when the device has an accessibility tree.",
    "The user watches the same screen live and may use it at the same time; a tool result that says",
    '"The user is also controlling this device." means they are. "Paused by the user" means wait for them.',
  ].join("\n");
}

/** The most recently active, non-archived agent the page created for `deviceKey`. */
export function findDeviceAgent<A extends ChatAgentLike>(
  agents: Iterable<A> | undefined,
  deviceKey: string,
): A | null {
  let latest: A | null = null;
  for (const agent of agents ?? []) {
    if (agent.archivedAt) continue;
    if (agent.labels?.[DEVICE_AGENT_LABEL] !== deviceKey) continue;
    if (!latest || agent.lastActivityAt > latest.lastActivityAt) latest = agent;
  }
  return latest;
}
