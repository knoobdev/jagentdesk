# craft-libs crates carried as source (ADR-0088)

FigCraft depends on [storytold/craft-libs](https://github.com/storytold/craft-libs) at one pinned rev,
`d00725a7ad5f9aeecf32686d600ea4ba376b83ed`. The crates in `crates/` are copies of that rev with
JAgentDesk patches. `vendor/figcraft/Cargo.toml` and `packages/figcraft-native/Cargo.toml` swap them in with
`[patch."https://github.com/storytold/craft-libs"]`. Every other craft-libs crate still comes from the git rev.

Each copy keeps the upstream code. The changes:

- Workspace-inherited keys in `Cargo.toml` are written out, because the copy has no craft-libs workspace.
- Code changes are marked `JAgentDesk (ADR-0088)` and explained where they are made.

Licence: MIT OR Apache-2.0, the same as craft-libs (`LICENSE-MIT`, `LICENSE-APACHE`, `NOTICE`).

| Crate             | Patch                                                                                                                                      |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `figcraft-format` | `ArchiveWriter::add_document_json` writes the document JSON through a 1 MiB buffer. Saving a 150 k-layer document went from 14 s to 0.3 s. |

## Updating

When FigCraft moves to another craft-libs rev:

1. Copy each crate from the new rev.
2. Write out its workspace keys again.
3. Re-apply the marked changes.
4. Update the rev in this file.

If upstream has taken a patch, drop the crate from this folder and from both `[patch]` tables.

To run a crate's tests:

```bash
cd vendor/craft-libs/crates/<crate>
cp ../../../figcraft/Cargo.lock .
cargo +1.95.0 test --offline
rm Cargo.lock
```
