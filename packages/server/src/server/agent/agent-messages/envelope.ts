import { renderPromptAttachmentAsText } from "../prompt-attachments.js";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type {
  AgentPromptContentBlock,
  AgentPromptInput,
  AgentTimelineItem,
} from "../agent-sdk-types.js";
import { withoutDaemonTurnContext } from "../durable-context/prompt-markers.js";

const agentIdSchema = z.string().min(1);
const sourceSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("external-message"),
    senderId: z.string().min(1),
    title: z.string().min(1),
  }),
  z.object({ kind: z.literal("change-request-update"), url: z.url() }),
  z.object({
    kind: z.literal("agent-message"),
    serverId: z.string().optional(),
    agentId: agentIdSchema,
    title: z.string().min(1).optional(),
  }),
  z.object({
    kind: z.literal("agent-notification"),
    serverId: z.string().optional(),
    agentId: agentIdSchema,
    title: z.string().min(1).optional(),
    event: z.enum(["finished", "errored", "permission-required", "closed"]),
  }),
]);
/** Senders a delivery names. A schedule fire is marked by the schedule module alone. */
export const agentPromptSourceSchema = sourceSchema;
export type AgentPromptSource = z.infer<typeof sourceSchema>;
type AgentNotificationEvent = Extract<AgentPromptSource, { kind: "agent-notification" }>["event"];

interface AgentMessage {
  id: string;
  /** Null for a person's prompt that needs a marker to keep its own row. */
  source: AgentPromptSource | null;
  text: string;
}

/**
 * ADR-0081 (Paseo #11175): every turn end, error, permission request and close of a child is a
 * compact tool call of its own name. The `agentMessage` metadata stays on the row as well, so
 * apps up to v0.12.8 keep rendering it as before and the row still opens the child.
 */
const NOTIFICATION_TOOL_NAMES: Record<AgentNotificationEvent, string> = {
  finished: "agent_finished",
  errored: "agent_errored",
  "permission-required": "agent_needs_permission",
  closed: "agent_closed",
};

/**
 * A marker follows the text it describes, so the prompt's first character stays the sender's
 * (a provider reads slash commands there) and the text needs no escaping. `length` bounds the
 * text, so marker syntax inside a body can never split it.
 */
const MARKER_START = "\n\n<jagentdesk-message ";
/** End of line, not end of string: a provider replay may carry text after the last marker. */
const MARKER_PATTERN = /^<jagentdesk-message((?:\s+[a-z-]+="[^"<>]*")+)\/>(?=\n|$)/;
/** A person's prompt containing this syntax gets its own marker so it replays as their text. */
const RESERVED_SYNTAX = /<jagentdesk-(?:message|system)\b/;

function escapeXml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    switch (character) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case '"':
        return "&quot;";
      default:
        return "&apos;";
    }
  });
}

function unescapeXml(value: string): string | null {
  if (/[<>]|&(?!amp;|lt;|gt;|quot;|apos;)/.test(value)) return null;
  return value.replace(/&(amp|lt|gt|quot|apos);/g, (_, entity: string) => {
    switch (entity) {
      case "amp":
        return "&";
      case "lt":
        return "<";
      case "gt":
        return ">";
      case "quot":
        return '"';
      default:
        return "'";
    }
  });
}

function markerAttributes(message: AgentMessage): Array<[string, string]> {
  const { source } = message;
  const attributes: Array<[string, string]> = [
    ["kind", source?.kind ?? "user-message"],
    ["message-id", message.id],
  ];
  if (source?.kind === "agent-message" || source?.kind === "agent-notification") {
    attributes.push(["source-agent-id", source.agentId]);
    if (source.serverId) attributes.push(["source-server-id", source.serverId]);
    if (source.title) attributes.push(["source-agent-title", source.title]);
  }
  if (source?.kind === "agent-notification") attributes.push(["event", source.event]);
  if (source?.kind === "external-message") {
    attributes.push(["sender-id", source.senderId]);
    attributes.push(["source-agent-title", source.title]);
  }
  if (source?.kind === "change-request-update") attributes.push(["source-url", source.url]);
  attributes.push(["length", String(message.text.length)]);
  return attributes;
}

export function formatAgentMessage(message: AgentMessage): string {
  // Providers trim a user prompt when they replay history, so the body never starts with
  // whitespace; otherwise the replayed body would fall short of `length`.
  const text = message.text.trimStart();
  const attributes = markerAttributes({ ...message, text })
    .map(([name, value]) => ` ${name}="${escapeXml(value)}"`)
    .join("");
  return `${text}\n\n<jagentdesk-message${attributes}/>`;
}

function parseAttributes(raw: string): Map<string, string> | null {
  const attributes = new Map<string, string>();
  for (const match of raw.matchAll(/\s+([a-z-]+)="([^"<>]*)"/g)) {
    const value = unescapeXml(match[2]);
    if (value === null || attributes.has(match[1])) return null;
    attributes.set(match[1], value);
  }
  return attributes;
}

function toMessage(attributes: Map<string, string>, text: string): AgentMessage | null {
  const id = attributes.get("message-id");
  if (!id) return null;
  if (attributes.get("kind") === "user-message") {
    if (attributes.has("source-agent-id") || attributes.has("event")) return null;
    return { id, source: null, text };
  }
  const source = sourceSchema.safeParse({
    kind: attributes.get("kind"),
    serverId: attributes.get("source-server-id"),
    // Trailing markers name it `source-url`; v1 envelopes named it `url`.
    url: attributes.get("source-url") ?? attributes.get("url"),
    agentId: attributes.get("source-agent-id"),
    senderId: attributes.get("sender-id"),
    event: attributes.get("event"),
    title: attributes.get("source-agent-title"),
  });
  return source.success ? { id, source: source.data, text } : null;
}

/**
 * Reads markers from the end; each one claims the `length` characters before it. Text left in
 * front of the first message is context the daemon prepended to the turn (a bot's context, a
 * handoff, a re-grounding block): a person's prompt containing marker syntax always carries its
 * own marker, so a marker chain at the end of a prompt was written by the daemon.
 */
function parseMarkedMessages(text: string): AgentMessage[] | null {
  const messages: AgentMessage[] = [];
  let rest = text.replace(/\n+$/, "");
  while (rest) {
    const markerStart = rest.lastIndexOf(MARKER_START);
    const marker = markerStart < 0 ? null : MARKER_PATTERN.exec(rest.slice(markerStart + 2));
    if (!marker) return messages.length && !RESERVED_SYNTAX.test(rest) ? messages : null;
    const attributes = parseAttributes(marker[1]);
    const length = attributes?.get("length");
    if (!attributes || !length || !/^\d+$/.test(length)) return null;
    const bodyStart = markerStart - Number(length);
    if (bodyStart < 0) return null;
    const message = toMessage(attributes, rest.slice(bodyStart, markerStart));
    if (!message) return null;
    messages.unshift(message);
    rest = rest.slice(0, bodyStart);
    // Providers replay the joined text blocks of a batch with one or two newlines between them.
    const previous = rest.replace(/\n+$/, "");
    if (previous === rest && rest) return null;
    rest = previous;
  }
  return messages.length ? messages : null;
}

// COMPAT(leadingJAgentDeskSystemEnvelope): added in v0.12.9, remove after 2027-12-01. Provider
// transcripts written before trailing markers (ADR-0081) open with a versioned
// <jagentdesk-system version="1"> envelope; stored history is never rewritten.
const LEGACY_ENVELOPE =
  /^<jagentdesk-system((?:\s+[a-z-]+="[^"<>]*")+)>\n([\s\S]*)\n<\/jagentdesk-system>$/;

function parseLegacyEnvelope(text: string): AgentMessage | null {
  const envelope = LEGACY_ENVELOPE.exec(text);
  const attributes = envelope ? parseAttributes(envelope[1]) : null;
  if (!envelope || !attributes || attributes.get("version") !== "1") return null;
  const body = unescapeXml(envelope[2]);
  if (body === null) return null;
  // Paseo #10864 sent a child's interim "ended its turn" notice with the neutral "message" event,
  // which apps showed as a message from the child.
  if (attributes.get("kind") === "agent-notification" && attributes.get("event") === "message") {
    attributes.set("kind", "agent-message");
    attributes.delete("event");
  }
  return toMessage(attributes, body);
}

function parseLegacyEnvelopes(text: string): AgentMessage[] | null {
  if (!text.startsWith("<jagentdesk-system ")) return null;
  // Bodies are XML escaped, so a literal closing tag unambiguously ends an entry.
  const messages = text
    .split(/(?<=<\/jagentdesk-system>)\n+(?=<jagentdesk-system )/)
    .map(parseLegacyEnvelope);
  return messages.every((message) => message !== null) ? messages : null;
}

function parseMessages(text: string): AgentMessage[] | null {
  return parseMarkedMessages(text) ?? parseLegacyEnvelopes(text);
}

/**
 * Reads the messages of one delivered prompt in either format: trailing markers (ADR-0081) and
 * v1 envelopes (ADR-0029). The handoff, re-grounding, nudge and recitation the daemon added to
 * the turn are not part of any message. Prose around them stays user text.
 */
export function parseAgentMessages(text: string): AgentMessage[] | null {
  const messages = parseMessages(text);
  if (messages) return messages;
  const core = withoutDaemonTurnContext(text);
  return core === text ? null : parseMessages(core);
}

/** True when the prompt carries only finish/status notifications and no other user or agent message. */
export function isNotificationOnlyPrompt(prompt: AgentPromptInput): boolean {
  let text: string;
  if (typeof prompt === "string") {
    text = prompt;
  } else {
    if (!Array.isArray(prompt)) return false;
    const parts: string[] = [];
    for (const block of prompt) {
      if (block.type !== "text" || "mimeType" in block) return false;
      parts.push(block.text);
    }
    text = parts.join("\n");
  }
  const messages = parseAgentMessages(text);
  return (
    messages !== null &&
    messages.length > 0 &&
    messages.every((message) => message.source?.kind === "agent-notification")
  );
}

export function parseAgentMessage(text: string): AgentMessage | null {
  const messages = parseAgentMessages(text);
  return messages?.length === 1 ? messages[0]! : null;
}

function renderMessageText(block: AgentPromptContentBlock): string[] {
  if (block.type === "image") return [];
  if (block.type === "text") return [block.text];
  return [renderPromptAttachmentAsText(block)];
}

export function prepareAgentMessage(
  prompt: AgentPromptInput,
  source?: AgentPromptSource,
  id?: string,
  options?: { wrapUserMessage?: boolean },
): { prompt: AgentPromptInput; messageId?: string } {
  if (!source && !options?.wrapUserMessage) {
    const submittedText =
      typeof prompt === "string"
        ? prompt
        : prompt
            .flatMap((block) =>
              block.type === "text" && !("mimeType" in block) ? [block.text] : [],
            )
            .join("\n");
    // Mark reserved syntax only when it arrived through the human send path. This provenance
    // must survive provider history, not only the accepted local row.
    if (!RESERVED_SYNTAX.test(submittedText)) return { prompt, messageId: id };
  }
  return envelopeMessage(prompt, source ?? null, id);
}

/**
 * Mark a prompt unconditionally. A person's prompt (`source` null) needs a marker only when it
 * contains marker syntax or shares a provider prompt with agent messages.
 */
export function envelopeMessage(
  prompt: AgentPromptInput,
  source: AgentPromptSource | null,
  id?: string,
): { prompt: AgentPromptInput; messageId: string } {
  const messageId = id ?? randomUUID();
  const text = typeof prompt === "string" ? prompt : prompt.flatMap(renderMessageText).join("\n\n");
  // Render textual attachments before marking, so provider replay still contains one
  // complete marked message instead of one followed by provider-rendered context.
  const marked = formatAgentMessage({ id: messageId, source, text });
  return {
    messageId,
    prompt:
      typeof prompt === "string"
        ? marked
        : [{ type: "text", text: marked }, ...prompt.filter((block) => block.type === "image")],
  };
}

/**
 * The same projection owns provider echoes, acceptance, import, and replay. A batched delivery
 * holds several messages; each becomes its own row.
 */
export function projectAgentMessages(item: AgentTimelineItem): AgentTimelineItem[] {
  if (item.type !== "user_message") return [item];
  const messages = parseAgentMessages(item.text);
  if (messages) return messages.map((message) => projectMessage(item, message));
  // System-injected envelopes belong to the projection; anything else that failed to parse keeps
  // its readable text minus the daemon's own syntax (never a verbatim marker or envelope).
  const envelope = isSystemInjectedEnvelope(item.text)
    ? item.text
    : withoutDaemonTurnContext(item.text);
  if (isSystemInjectedEnvelope(envelope)) {
    const projected = projectSystemEnvelope(item);
    return projected ? [projected] : [];
  }
  return [stripDaemonSyntaxFallback(item)];
}

/**
 * Last resort when a delivery cannot be parsed: the row keeps the readable text but never the
 * daemon's own syntax — a parse failure must not surface `<jagentdesk-message …/>` markers or
 * `<jagentdesk-system …>` envelopes verbatim (they showed as raw prompt text in the timeline).
 */
function stripDaemonSyntaxFallback(
  item: Extract<AgentTimelineItem, { type: "user_message" }>,
): AgentTimelineItem {
  if (!RESERVED_SYNTAX.test(item.text)) return item;
  const stripped = item.text
    .replace(/(?:^|\n)<jagentdesk-message(?:\s+[a-z-]+="[^"<>]*")*\/>(?=\n|$)/g, "")
    .replace(
      /(?:^|\n)<jagentdesk-system(?:\s+[a-z-]+="[^"<>]*")?>\n[\s\S]*?\n<\/jagentdesk-system>/g,
      "",
    )
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return stripped === item.text || !stripped ? item : { ...item, text: stripped };
}

/** One prompt as one row; null when the prompt is a hidden system envelope. */
export function projectAgentMessage(item: AgentTimelineItem): AgentTimelineItem | null {
  if (item.type !== "user_message") return item;
  const message = parseAgentMessage(item.text);
  if (message) return projectMessage(item, message);
  return parseAgentMessages(item.text) ? item : projectSystemEnvelope(item);
}

function projectSystemEnvelope(
  item: Extract<AgentTimelineItem, { type: "user_message" }>,
): AgentTimelineItem | null {
  const envelope = isSystemInjectedEnvelope(item.text)
    ? item.text
    : withoutDaemonTurnContext(item.text);
  if (!isSystemInjectedEnvelope(envelope)) return item;
  // Schedule bodies include their run ID, keeping identity stable across acceptance
  // and provider replay even when the provider assigns its own message ID.
  const text = envelope.slice("<jagentdesk-system>\n".length, -"\n</jagentdesk-system>".length);
  if (!/^Schedule(?: "[\s\S]*")? fired \(id=[^,\n]+, run=[^)\n]+\)\.\n/.test(text)) {
    // COMPAT(legacySystemEnvelope): added in v0.11.1; remove after 2027-04-08
    // once legacy notification history is retired. Only schedule fires are visible.
    return null;
  }
  return {
    type: "tool_call",
    callId: `jagentdesk-system:${createHash("sha256").update(envelope).digest("hex")}`,
    name: "heartbeat",
    status: "completed",
    error: null,
    detail: { type: "plain_text", text, icon: "sparkles" },
  };
}

const AGENT_MESSAGE_CALL = "jagentdesk-agent-message:";
const CHANGE_REQUEST_CALL = "jagentdesk-change-request:";
const EXTERNAL_MESSAGE_CALL = "jagentdesk-external-message:";

/** The delivery ids a timeline item stands for, as the projection below names them. */
export function projectedMessageIds(item: AgentTimelineItem): string[] {
  if (item.type === "user_message")
    return [item.clientMessageId, item.messageId].filter((id) => id !== undefined);
  if (item.type !== "tool_call") return [];
  return [AGENT_MESSAGE_CALL, CHANGE_REQUEST_CALL, EXTERNAL_MESSAGE_CALL]
    .filter((prefix) => item.callId.startsWith(prefix))
    .map((prefix) => item.callId.slice(prefix.length));
}

/**
 * The daemon decides how each delivered message reads: a person's text stays a message, peer
 * messages keep their sender, and everything the daemon reports is a completed tool call.
 */
function projectMessage(
  item: Extract<AgentTimelineItem, { type: "user_message" }>,
  message: AgentMessage,
): AgentTimelineItem {
  const { source } = message;
  if (!source) return { ...item, text: message.text, clientMessageId: message.id };
  if (source.kind === "change-request-update") {
    return {
      type: "tool_call",
      callId: `${CHANGE_REQUEST_CALL}${message.id}`,
      name: "change_request_update",
      status: "completed",
      error: null,
      detail: { type: "plain_text", text: message.text },
    };
  }
  if (source.kind === "external-message") {
    return {
      type: "tool_call",
      callId: `${EXTERNAL_MESSAGE_CALL}${message.id}`,
      name: "external_message",
      status: "completed",
      error: null,
      // The sender (a Slack user and channel, MCP servers) is the row's label.
      detail: { type: "plain_text", label: source.title, text: message.text },
    };
  }
  const sender = {
    id: source.agentId,
    ...(source.serverId ? { serverId: source.serverId } : {}),
    ...(source.title ? { title: source.title } : {}),
  };
  if (source.kind === "agent-notification") {
    return {
      type: "tool_call",
      callId: `${AGENT_MESSAGE_CALL}${message.id}`,
      agentMessage: { event: source.event, sender, text: message.text },
      name: NOTIFICATION_TOOL_NAMES[source.event],
      status: "completed",
      error: null,
      detail: {
        type: "plain_text",
        label: source.title ?? source.agentId,
        text: message.text,
        icon: "bot",
      },
    };
  }
  return {
    type: "tool_call",
    callId: `${AGENT_MESSAGE_CALL}${message.id}`,
    agentMessage: { event: "message", sender, text: message.text },
    // COMPAT(agentMessageToolEnvelope): added in v0.11.1; remove after 2027-04-08
    // once clients can accept a dedicated timeline variant. Older clients still
    // parse this existing shape and can expand the delivered body.
    name: "agent_message",
    status: "completed",
    error: null,
    detail: { type: "plain_text", text: message.text, icon: "bot" },
  };
}

/**
 * Wrap a body in <jagentdesk-system>…</jagentdesk-system> so the receiving agent
 * recognizes the prompt as system-injected context — not a user turn.
 * Used by schedule fires and forum wakes (ADR-0029 §1); agent messages use trailing markers.
 */
export function formatSystemNotificationPrompt(reason: string): string {
  return `<jagentdesk-system>\n${reason}\n</jagentdesk-system>`;
}

const SYSTEM_ENVELOPE_PATTERN = /^<jagentdesk-system>\n[\s\S]*\n<\/jagentdesk-system>$/;

export function isSystemInjectedEnvelope(text: string): boolean {
  return SYSTEM_ENVELOPE_PATTERN.test(text);
}
