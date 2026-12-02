import { ZodRealError } from "zod";
import type { z } from "zod";
import { SessionOutboundMessageValidators } from "../generated/validation/ws-outbound.aot.js";
import type { SessionOutboundMessage, WSOutboundMessage } from "../messages.js";
import { safeParseSkippingUnknownVariants, type WireReadResult } from "./unknown-variants.js";
import { sessionOutboundMessageOptions, WSOutboundEnvelopeSchema } from "./ws-outbound-envelope.js";

type ValidationResult<T> = { success: true; data: T } | { success: false; error: z.ZodError };

interface GeneratedValidator<T> {
  safeParse(input: unknown): ValidationResult<T>;
}

// zod-aot emits runtime JavaScript from the message schemas but not its TypeScript surface.
// Protocol regression tests cover the patched compiler cases behind this boundary.
// Only the large and frequent messages have one (ws-outbound-generated-types.ts); the zod schema
// validates the others. Android and iOS swap the generated module for an empty map (metro.config.cjs).
const generatedValidators = SessionOutboundMessageValidators as Partial<
  Record<SessionOutboundMessage["type"], GeneratedValidator<SessionOutboundMessage>>
>;

let zodValidators: Map<string, GeneratedValidator<SessionOutboundMessage>> | null = null;

function sessionMessageValidator(type: string): GeneratedValidator<SessionOutboundMessage> {
  const generated = generatedValidators[type as SessionOutboundMessage["type"]];
  if (generated) return generated;
  return zodValidator(type);
}

function zodValidator(type: string): GeneratedValidator<SessionOutboundMessage> {
  zodValidators ??= new Map(
    sessionOutboundMessageOptions.map((option) => [
      option.shape.type.value,
      option as unknown as GeneratedValidator<SessionOutboundMessage>,
    ]),
  );
  // The envelope accepted the tag, so every known tag has a schema.
  return zodValidators.get(type) as GeneratedValidator<SessionOutboundMessage>;
}

let sessionTags: Set<unknown> | null = null;

/**
 * The envelope: pong, challenge, or a session message with a known tag. A well-formed session
 * envelope is accepted without parsing; anything else goes through the zod envelope schema for its
 * issues. zod strips keys a schema does not declare, so it would hand on `{ type }` without its
 * payload: keep the original message, which the next step validates whole.
 */
function validateEnvelope(input: unknown): ValidationResult<WSOutboundMessage> {
  sessionTags ??= new Set(sessionOutboundMessageOptions.map((option) => option.shape.type.value));
  if (
    typeof input === "object" &&
    input !== null &&
    (input as { type?: unknown }).type === "session"
  ) {
    const message = (input as { message?: unknown }).message;
    if (
      typeof message === "object" &&
      message !== null &&
      !Array.isArray(message) &&
      sessionTags.has((message as { type?: unknown }).type)
    ) {
      return { success: true, data: { type: "session", message } as WSOutboundMessage };
    }
  }
  const result = WSOutboundEnvelopeSchema.safeParse(input);
  if (!result.success) return result;
  if (result.data.type !== "session") return result as ValidationResult<WSOutboundMessage>;
  const message = (input as { message: unknown }).message;
  return { success: true, data: { ...result.data, message } as WSOutboundMessage };
}

// The message validator reports paths relative to the message, nested issues included. Generated
// validators root the issues inside a union branch or a record key at the message; zod roots them
// at the union or key. Both come out rooted at the envelope.
function underMessage(
  issue: z.core.$ZodIssue,
  root: readonly PropertyKey[],
  nestedRelative: boolean,
): z.core.$ZodIssue {
  const path = [...root, ...issue.path];
  const nestedRoot = nestedRelative ? path : root;
  switch (issue.code) {
    case "invalid_union":
      return issue.inclusive === false
        ? { ...issue, path }
        : {
            ...issue,
            path,
            errors: issue.errors.map((branch) =>
              branch.map((nested) => underMessage(nested, nestedRoot, nestedRelative)),
            ),
          };
    case "invalid_key":
    case "invalid_element":
      return {
        ...issue,
        path,
        issues: issue.issues.map((nested) => underMessage(nested, nestedRoot, nestedRelative)),
      };
    default:
      return { ...issue, path };
  }
}

/**
 * Validates one daemon message. List elements with a variant this client does not know are
 * skipped and reported in `skipped`; see `unknown-variants.ts`.
 */
export function validateWSOutboundMessage(input: unknown): WireReadResult<WSOutboundMessage> {
  return safeParseSkippingUnknownVariants({ safeParse: validateExactly }, input);
}

function validateExactly(input: unknown): ValidationResult<WSOutboundMessage> {
  const envelope = validateEnvelope(input);
  if (!envelope.success || envelope.data.type !== "session") {
    return envelope;
  }
  const message = envelope.data.message;
  const validator = sessionMessageValidator(message.type);
  const result = validator.safeParse(message);
  if (!result.success) {
    const nestedRelative = generatedValidators[message.type] === undefined;
    return {
      success: false,
      error: new ZodRealError(
        result.error.issues.map((issue) => underMessage(issue, ["message"], nestedRelative)),
      ),
    };
  }
  // Message validators return a new object when they apply defaults.
  if (result.data === message) {
    return envelope;
  }
  return { success: true, data: { ...envelope.data, message: result.data } };
}
