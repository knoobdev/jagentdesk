// Android and iOS (metro.config.cjs swaps this in for the zod-aot output): hermesc needs far more
// memory than CI has to compile the generated validators (the iOS IPA job was killed in v0.9.53).
// With no generated validator, `validation/ws-outbound.ts` validates every daemon message with its
// zod schema, as it already does on web and desktop for the messages that have none
// (`validation/ws-outbound-generated-types.ts`).
//
// This module must export everything `validation/ws-outbound.ts` reads from the generated module,
// under the same names. When an earlier version left a name out, it was undefined on phones, every
// daemon message threw in validation, and phones could not connect after pairing ("challenge timed
// out; refusing unsigned hello"). `ws-outbound-zod-validator.native-path.test.ts` runs that path.

/** No generated validators: the zod schema validates every session message. */
export const SessionOutboundMessageValidators: Record<string, never> = {};
