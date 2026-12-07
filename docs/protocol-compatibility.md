# Protocol Compatibility

The app and the daemon are separate products that ship separately. A user updates the app from an app store or a desktop auto-update; they update the daemon when they feel like it. Every combination happens in the wild: new app against an old daemon, old app against a new daemon, and both sides months apart.

In development both sides are always the same version, which is why this is the constraint contributors miss most often.

Two contracts follow from it.

## The protocol contract: always compatible

A schema change must not break parsing in either direction. An old app still parses messages from a new daemon. A new daemon still parses messages from an old app.

- New fields are `.optional()` with a sensible default.
- Never flip optional to required, remove a field, or narrow a type. `string` to `enum` and nullable to non-null are both narrowing.
- A field you stop sending stays accepted. You stop writing it, you don't stop reading it.
- Wire schemas are pure structural declarations. No `.transform()`, `.catch()`, or `.preprocess()` on WebSocket message schemas — normalization happens in an explicit pass after validation. The reason is in [protocol-validation.md](protocol-validation.md): inbound validators are generated, and the generator only compiles pure schemas.
- Plain `z.union()` is forbidden when every branch shares a literal tag. Use `z.discriminatedUnion()`.
- Wire objects ignore keys they do not know. Never put `.strict()` or `z.strictObject` on a schema that reads another process's data. `packages/protocol/tests/validation/evolvability.test.ts` audits every app↔daemon schema. Strict objects belong to local files that should reject typos, such as the `config.json` copies in `packages/server/src/server/persisted-config.ts`. The browser automation request is the one wire exception: it rejects legacy tab targeting so a request cannot run against the wrong tab.
- An unknown variant inside a list costs one element. Readers parse through `safeParseSkippingUnknownVariants` (`packages/protocol/src/validation/unknown-variants.ts`): an unrecognized tag or enum value inside an array drops that element and keeps the message. Outside an array the read fails with `unknownVariant: true` and the reader drops that one message. Schemas stay closed, so consumer `switch`es stay exhaustive. Pruning reaches a list only through objects, arrays, and discriminated unions; a list under a plain `z.union()` branch or a record value is not pruned.
- Skipping is not support. When an old reader must see something for the feature to make sense, gate the new value at serialization ([architecture](architecture.md#compatibility-rules)).
- `.default()` belongs on primitive leaves only, never on item schemas inside large arrays or big inbound containers.

Two questions to ask before you commit a schema change:

1. Does a six-month-old app still parse this message?
2. Does a six-month-old daemon still send something this app accepts?

If you can't answer both with yes, the change isn't done.

Schemas live in `packages/protocol/src/messages.ts`. New RPC names follow [rpc-namespacing.md](rpc-namespacing.md).

## The feature contract: per feature, gated once

Features don't have to work across versions. A new feature usually needs a new daemon capability, and old daemons don't have it.

The app checks for the capability and either runs the feature or tells the user to update the host.

- **No fallback paths.** Don't build a degraded version of the feature for old daemons. Don't fan out across legacy RPCs to simulate a capability that isn't there. The user updates or doesn't get the feature.
- **No defensive branches spread through the feature.** Detection happens in one place, and everything downstream reads a clean shape.
- Capability flags live in `features` on the `server_info` message (`packages/protocol/src/messages.ts`, the `server_info` schema).

Existing functionality keeps working across versions because of the protocol contract. Gating a new feature never substitutes for that.

## Large transport messages

Framing is negotiated per physical connection. `binary_chunking_v1` in hello and
optional `server_info.features.binaryChunkingV1` turn on chunking. Optional
`frame_codecs` in hello and `server_info.features.frameCodecs` pick a stateless
per-frame codec (`"deflate-raw"` today): both sides take the first codec the daemon
lists that the client also has, so the choice does not depend on client list order.
Older peers omit these fields and keep ordinary, uncompressed frames with their
existing size limits.

Framing sits outside serialization and inside relay encryption, so each encrypted
relay frame fits the Worker's 32 MiB limit while the logical message stays bounded at
100 MiB. The same limit caps decompression, which blocks decompression bombs.
`hello`, `server_info`, frames under 1024 bytes and incompressible frames stay as they
are. The daemon sends `server_info` before the codec applies, because the client picks
its codec from it; a routed host frame whose enclosed frame is already compressed is
not compressed again.

The reserved binary opcode `0x31` is followed by version `1`, the original kind (`0`
text, `1` binary) and flag bits START (`0x01`), END (`0x02`) and ENCODED (`0x04`).
Compression runs once per logical frame, before chunking. A single encoded frame
(`0x07`) works without `binary_chunking_v1`; unencoded and multi-chunk sequences need
it. An ENCODED frame without a negotiated codec, or a sequence whose ENCODED flag
changes, closes the connection.

A client leaves `frame_codecs` out when its transport reports `local` (loopback TCP,
Unix socket, named pipe, desktop socket), unless `capabilities` lists codecs
explicitly: compression costs CPU and saves nothing on this machine. The app lists
them explicitly for the Tailscale proxy, which listens on loopback but crosses the
tailnet. Hosts routed through a local origin still compress end to end.

Codecs are host-supplied (`DaemonClientConfig.frameCodecs`): `node:zlib` for the
daemon, CLI and SDK (synchronous up to 256 KiB, libuv past it),
`CompressionStream("deflate-raw")` on web and Electron, and the
`jagentdesk-compression` Expo module on iOS and Android. Async codecs keep strict FIFO
order. When a peer disconnects, the daemon awaits `flushInbound()` before `close()`,
so a request sent just before the drop still applies. React Native sockets cannot
report write drain; their outbound messages keep the physical frame limit.

## Terminal ANSI replay

Keep advertising `features["terminal-restore-modes"]` forever: released v0.9.x apps use it to request
ANSI restore. Without `terminal_chunked_replay`, send one Restore frame with 200
history rows by default, clamped to 0–500. Capable clients receive bounded ANSI
chunks and request their configured history, clamped to 0–10,000. JSON snapshot
opcodes remain parseable but are no longer sent or rendered. Omitting `restore`
requests subsequent live output only. The SDK supplies an explicit full replay
when `subscribeTerminal` has no restore options.

## Every shim is tagged and dated

A shim that exists for old-app or old-daemon support carries a comment naming it, the version it arrived in, and when it can go:

```ts
// COMPAT(workspaceFileEditing): added in v0.2.0, remove after 2027-01-18 once daemon floor >= v0.2.0.
```

`rg "COMPAT\("` is the full cleanup backlog, so:

- One tag per shim, at the site that has to be deleted.
- Give it a name, a version, and a removal condition or date. Six months out is the usual default.
- Never bury compatibility in an untagged `??` fallback or an optional-chain tunnel. Untagged back-compat never gets removed, because nobody can find it.

When a tag's condition is met, delete the shim and the tag in the same change.

## Removed features

Retiring a whole feature is the one case where its message schemas are deleted rather than kept.
Older clients calling the removed RPCs receive the normal `rpc_error` with `code: "unknown_schema"`,
and `server_info.features` stops advertising the feature, so older apps hide it.

- Keep accepting ids an older daemon still sends inside shared lists, so the whole list parses, and
  drop them after parsing. Tag the shim, as `COMPAT(adr0055)` and `COMPAT(adr0091)` do in
  `packages/protocol/src/builtin-plugins.ts`.
- Ignore stale `builtinPlugins` keys in `config.json`. A removed key of a strict config object stays
  in the schema, described as ignored (`features.webUi.crossOriginIsolation`, ADR-0091), or the
  daemon refuses a config.json that still sets it.
- Leave the feature's ordinary data on disk, unread. Delete stored credentials and caches once at
  daemon start (`packages/server/src/server/retired-figma-data.ts` for Figma,
  `retired-figcraft-data.ts` for FigCraft): credentials must not outlive the code that used them.

## Recent additive changes

- v0.9.57: `remote_exec.*` RPCs and the `remote_exec.job_updated` push. `SshServer` gained optional `via` and `remoteExec` fields. Old clients ignore the new fields and never send the new types; old daemons never send them.
- v0.9.58: `RemoteJob` gained optional `noCode` and `sources` fields. Old clients parse jobs without them; old daemons never send them.
- v0.9.59: `providers.custom.list|save|delete|test` requests and responses; provider config entries gained an optional `api` block. Old clients never send the new requests and the settings section shows the daemon's error on old daemons.

## QA

Tests don't fully cover compatibility. If you touched `packages/protocol`, say in the pull request why an older app still parses your message and why an older daemon still satisfies your app. See [qa.md](qa.md).
