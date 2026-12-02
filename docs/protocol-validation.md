# Protocol Validation

The client validates the large and frequent inbound WebSocket messages with zod-aot generated validators and every other message with its Zod schema. Zod remains the authoring source of truth for schemas and TypeScript types.

The reason is mobile performance. A captured 353 KB provider snapshot cost about 10.9 ms and 5.9 MB allocated per message for `JSON.parse` plus Zod on Hermes. After moving provider-model normalization out of the schema so zod-aot could compile the hot subtree, the generated validator path measured about 2.5 ms and 1.2 MB allocated.

## Runtime Path

`packages/protocol/src/validation/ws-outbound.ts` is the shipped boundary. It accepts a well-formed session envelope with a known `type` tag without parsing it, and sends anything else through the Zod envelope schema for its issues. It then validates the message with its generated validator, or with its Zod schema when it has none, and returns the validated data. Issue paths from the message validator, including nested union branches, are rooted at the envelope (`message`, …) on both paths, so callers see the same issues whichever validator ran. It does not normalize or repair the result. When the only failures are unknown variants inside lists, the boundary removes those elements and validates once more ([protocol-compatibility](protocol-compatibility.md#the-protocol-contract-always-compatible)). The reader classifies failures from the issue list, so it behaves the same over the generated validator and Zod, and a valid message pays nothing extra.

Only the types listed in `packages/protocol/src/validation/ws-outbound-generated-types.ts` get a generated validator: streams, timelines, agent snapshots and lists, workspace and checkout updates, provider snapshots. Generated code is ~40× faster than Zod on a 150-entry timeline page and ~2× on a stream chunk, and costs nothing at runtime that Zod would not. Generating one validator for each of the ~1,000 message types made 13.5 MB of source, 10.5 MiB of the desktop's 26.6 MiB startup bundle and +23 MB of renderer heap, for RPC responses that arrive once. Add a type to the list when it carries timelines, snapshots or lists that grow with use, or arrives many times a second.

Keep one generated function per message type. zod-aot inlines every nested schema into the function it compiles, so compiling `WSOutboundMessageSchema` as a whole produced one 11 MB function. On V8 (daemon clients, plugin hosts, the CLI, and Electron), the Maglev tier compiled that function once it was hot, allocating about 800 MB and stalling for seconds, and compiled it again after each deoptimization. Hermes has no JIT, so mobile never showed it. `packages/protocol/tests/validation/ws-outbound.test.ts` fails if a generated function grows past 1 MB.

Android and iOS bundles swap the generated module for `packages/app/src/native/ws-outbound-zod-validator.ts` (`metro.config.cjs`), an empty validator map, because hermesc cannot compile the generated output within CI memory. Phones validate every message with Zod; `packages/app/src/native/ws-outbound-zod-validator.test.ts` checks that both paths accept and reject the same messages.

Generated validators preserve unknown keys where Zod object parsing strips them. The client dispatch path uses known `type` and payload fields, so either result is accepted for inbound messages. The wire format is unchanged.

Every client builds the Zod schemas of the whole protocol (`messages.ts`), tens of thousands of schema objects. The repo patches zod (`patches/zod+4.4.3.patch`, see `scripts/postinstall-patches.mjs`) so a schema carries no per-instance closures and shares its traits set: a string or number schema went from 4–7 KB to ~0.5 KB, and the renderer's JS heap on the Welcome screen went from 103 to 57 MB.

The built daemon makes the same swap. Its only `DaemonClient`s are the in-process plugin workers and connected-host links, both low traffic, and the generated module costs it about 26 MB of heap and 0.8 s of startup. `packages/server/src/server/outbound-validator-swap.ts`, installed first thing in `daemon-worker.ts`, redirects the generated module to `ws-outbound-zod-validators.ts` with `module.registerHooks` (Node 22.15+; older Node and tsx dev runs keep the generated module). Hooks see only modules resolved after registration, so the daemon must load `@jagentdesk/client` through dynamic imports (`host-client-runtime.ts`, the built-in plugin child in `plugins/runtime.ts`). A static import of the client anywhere in the daemon graph brings the generated module back.

Keep the generated output Latin-1. V8 holds a module's source as one string, and one character above U+00FF stores the whole 23 MB file two bytes per character; zod-aot's own header comment did that. The generator escapes such characters, and the protocol, client and server builds run `scripts/latin1-js-output.mjs` over their emitted JavaScript for the same reason.

Generated validators preserve unknown keys where Zod object parsing strips them. The client dispatch path uses known `type` and payload fields, so this passthrough behavior is accepted for inbound messages. The wire format is unchanged.

Provider model normalization is a parser-side compatibility shim in the client consumers that need it. Newer daemons normalize at the provider registry source.

## Codegen Ownership

The protocol package owns generation.

- `packages/protocol/src/validation/ws-outbound-envelope.ts` defines the tag-only envelope schema and exposes the session message schemas.
- `packages/protocol/src/validation/ws-outbound-generated-types.ts` lists the session messages that get a generated validator.
- `packages/protocol/scripts/generate-validation-aot.mjs` writes the zod-aot discovery entry and the runtime schema metadata for the listed types, runs the exact-pinned compiler, and applies the small local compiler patches before generation. It also emits the `type` → validator map the boundary dispatches through.
- `packages/protocol/scripts/watch-validation-aot.mjs` reruns generation while editing protocol sources.
- `packages/protocol/codegen/generated/ws-outbound.compile.ts`, `packages/protocol/src/generated/validation/ws-outbound.aot.ts`, and `packages/protocol/src/generated/validation/ws-outbound-schema-metadata.ts` are generated and gitignored. The metadata module lets generated code reach schema fallback/default values.

Generation runs from protocol-owned lifecycle hooks: `prebuild`, `pretypecheck`, `pretest`, and `watch`. Installs do not run generation: published packages consume protocol from prebuilt `dist`, and local build/typecheck/test flows generate the source file at the point it is actually needed.

## Regression Tests

zod-aot is exact-pinned and young enough that compiler patches are treated as part of this package. `packages/protocol/tests/validation/ws-outbound.test.ts` keeps small regression tests for the patched cases:

- discriminated-union branch output must propagate `.default()` fields
- current sequential item routing must accept `tool_call`-like status branches
- generated runtime imports must keep `.js` extensions for packaged Node ESM
- the WebSocket envelope accepts a minimal valid message and rejects a corrupted one

## Schema Purity

Message schemas are structural declarations. Do not put `.transform()`, `.catch()`, or `.preprocess()` on WebSocket message schemas. If parsed data needs normalization, put it in an explicit consumer or post-validation pass.

Use `z.discriminatedUnion()` when every branch has a shared literal tag. Plain `z.union()` is acceptable only when there is no shared literal discriminator or when a generated-code regression test proves that specific shape is miscompiled.

Defaults are allowed only on primitive leaves. Do not place `.default()` on large arrays, item schemas, or big containers in inbound message schemas.
