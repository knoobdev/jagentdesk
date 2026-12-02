import { WSOutboundMessageSchema as SourceWSOutboundMessageSchema } from "@jagentdesk/protocol/messages";
import {
  WSOutboundEnvelopeSchema,
  sessionOutboundMessageOptions,
} from "@jagentdesk/protocol/validation/ws-outbound-envelope";

// What the daemon loads in place of the zod-aot validator (outbound-validator-swap.ts). The same
// shape as packages/app/src/native/ws-outbound-zod-validator.ts, which Android and iOS ship: it
// exports every name the generated module exports, over zod's own parser.

/**
 * The envelope validator. zod strips keys a schema does not declare, so a session envelope parsed
 * by zod would hand the per-message validator `{ type }` without its payload; keep the original
 * message so the next step validates the whole of it.
 */
export const WSOutboundEnvelope = {
  safeParse(input: unknown) {
    const result = WSOutboundEnvelopeSchema.safeParse(input);
    if (!result.success || result.data.type !== "session") return result;
    const message = (input as { message: unknown }).message;
    return { success: true as const, data: { ...result.data, message } };
  },
};

/** One validator per session message type, keyed by the message's `type` tag. */
interface MessageValidator {
  safeParse(input: unknown): unknown;
}

export const SessionOutboundMessageValidators: Record<string, MessageValidator> =
  Object.fromEntries(
    sessionOutboundMessageOptions.map((option) => [option.shape.type.value, option]),
  );

/** Kept for callers that validate the whole outbound message in one pass. */
export const WSOutboundMessageSchema = {
  safeParse: (input: unknown) => SourceWSOutboundMessageSchema.safeParse(input),
};
