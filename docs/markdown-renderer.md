# Markdown renderer

Chat replies and Markdown file previews render through one engine, `react-native-enriched-markdown`. Pacing and the streaming split are covered in [agent-stream-performance.md](agent-stream-performance.md).

## Source adaptation

Every surface passes its Markdown through `prepareMarkdownSource` (`packages/app/src/components/markdown/source.ts`) before the engine sees it. It parses with mdast and GFM tables, so GFM decides what the source means, then edits the source where MD4C reads it differently. MD4C opens a table only when the header row starts a paragraph; models often write a table directly under a line of prose, which GitHub renders as a table. The adapter inserts a blank line, keeping quote markers, list indentation and line endings, before every table that directly follows a paragraph. A source edit ships with the JavaScript bundle; the same fix in `cpp/md4c` would need a WASM rebuild and a native client rebuild.

Comment HTML is normalized to Markdown before parsing (`components/markdown/html.ts`). `<br>` becomes a Markdown hard break, except inside a table, where a newline would end the row. There it becomes U+2028, and `cpp/parser/MD4CParser.cpp` turns U+2028 back into a line break in table cell text, never in code. Copy paths (web selection copy, the native table serializers) write a cell's line break back as `<br>`.

While `streaming` is true, `stabilizeStreamingMarkdown` (`components/markdown/streaming-stabilize.ts`) runs before `prepareMarkdownSource`. It closes unfinished inline constructs (code spans, emphasis, strikethrough, links) and withholds incomplete block prefixes (headings, Setext underlines after paragraphs, list and task markers, empty quotes and admonitions, opening and partial closing code fences, unconfirmed tables, images, HTML tags and comments), so a streaming reply does not flash raw delimiters or flip block types. An unfinished link renders with link styling through `PENDING_MARKDOWN_LINK` and does nothing when pressed until its destination arrives. Completed text bypasses stabilization.

## LaTeX math

`components/markdown/math.ts` accepts `$...$`, `$$...$$`, `\(...\)`, `\[...\]`, and closed `math` fences (` ```math ` or `~~~math`). Inline `$...$` requires non-alphanumeric outer boundaries, no inner edge spaces, and no leading currency number or shell prose. Escaped `\[1, 2\]` citations, `$PATH`, regexes, and `latex` or `tex` code fences stay literal. Non-math messages skip scanning with a fast character check and do not trigger an `mdast` parse. Adapted expressions canonicalize to `$...$` or `$$...$$` for `md4c`, escape table pipes inside table rows, and flank adjacent CJK characters with hair spaces.

On web and Electron, `react-native-enriched-markdown` loads KaTeX (`htmlAndMathml` output with `.woff2` fonts) lazily when a document contains a math node. It caches rendered HTML in a 256-entry LRU, and the root UI font rule skips `[role="math"]` and `.katex` elements. Selection copy restores `[data-math-source]` to `$...$` or `$$\n...\n$$` without hidden `.katex-mathml` or `annotation` nodes. Chat Find ignores `.katex-mathml`, `annotation`, and `annotation-xml` nodes.

On iOS and Android, native views render with RaTeX (`enableMath: true` in `packages/app/package.json`). F-Droid builds (`JAGENTDESK_FDROID_BUILD=1`) disable native RaTeX in Gradle and `postinstall.mjs`, falling back to raw LaTeX. On 32-bit `x86` Android devices without `libratex_ffi.so`, the math views catch `Throwable` and render raw LaTeX text.

While streaming, `streaming.ts` keeps open `$$`, `\[`, and `math` fences in the unsealed tail so equations never split across blocks. Incomplete inline and display math stays withheld or literal until its closing delimiter arrives.

## The fork

The library is a private workspace, `packages/react-native-enriched-markdown`. It is upstream [enriched-markdown](https://github.com/software-mansion/enriched-markdown) at npm `1.2.0-nightly-20261014-766fc0e67` (upstream commit `766fc0e67`) plus JAgentDesk's changes, which lived in a `patch-package` patch until the package moved into the repository. It is never published. Keep the name `react-native-enriched-markdown`: autolinking, the Gradle project `:react-native-enriched-markdown`, the CocoaPods spec and app imports all use it.

The package keeps the npm tarball's layout, including its build output:

- Metro, Vitest and TypeScript load `lib/`, not `src/`. A JavaScript change edits `src/` and the matching `lib/module` and `lib/typescript` files.
- `android/generated` and `ios/generated` are checked-in codegen output (`includesGeneratedCode`). A change to a native component spec regenerates both.
- `src/web/wasm/md4c.js` and `lib/module/web/wasm/md4c.js` are an Emscripten build of `cpp/md4c`, `cpp/parser` and `cpp/wasm`. A parser change rebuilds both, or web keeps the old behavior while iOS and Android change. Build with emsdk 4.0.10, installed natively (`./emsdk install 4.0.10 && ./emsdk activate 4.0.10`, then `source emsdk_env.sh` in the build shell only): run `cpp/wasm/build.sh` with `OUT_DIR` set to `src/web/wasm` and the `-s GROWABLE_ARRAYBUFFERS=0` line removed. That version has no such setting, and it rebuilds the committed file byte for byte from unchanged sources; check that before building a change. The `lib/module` copy is the Babel output of `src`: when the JavaScript glue is unchanged, replace only the WASM payload string in `lib/module/web/wasm/md4c.js` and in its `.map`. Never rebrand or reformat these files: the binary payload contains compiler build paths, and changing their spelling corrupts section lengths. A successful bundle export does not prove the parser can initialize; check rendered Markdown in the browser.
- Upstream's Gradle, CMake and CocoaPods scripts detect upstream's own monorepo by the paths `packages/core` and a root `vendor/`. Do not add either path to this repository.
- `postinstall.mjs` downloads the tree-sitter grammars into the ignored `cpp/highlight/vendor/grammars` and `vendor/tree-sitter`, and downloads RaTeX into `ios/vendor` when `enableMath` is true (unless `JAGENTDESK_FDROID_BUILD=1`). The `enriched-markdown` block in `packages/app/package.json` chooses the languages and enables native math.
- Formatting, lint and knip skip the package.

CI does not build native code or run the fork's Robolectric suites. For Android changes, run them from `packages/app/android` after `expo prebuild`:

Native changes require a client rebuild; JavaScript refresh cannot enable compiled grammars.

Some fork changes are backports. A sync past the upstream version drops them in favour of upstream's code:

| Fork change                                                         | Upstream                                                                                                                                                     | Released in |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------- |
| Android long-press drag selection keeps parent intercept disallowed | [#1012](https://github.com/software-mansion/enriched-markdown/pull/1012)                                                                                     | `1.2.0`     |
| Android nested list items start their text after their own marker   | [#1015](https://github.com/software-mansion/enriched-markdown/pull/1015), [#1023](https://github.com/software-mansion/enriched-markdown/pull/1023) (Android) | `1.2.0`     |

Android measures and displays a reply with the same span order, and applies list line height before blockquote spacers, so a list with nested quotes fits above its turn footer. `ListBlockquoteMeasurementTest` covers it.

## Copy controls

Code blocks and plain quotes have a copy control in their top trailing corner. Native code blocks use the library's compiled grammars. On native, the code block and quote container views share one control (`HeaderCopyButton` on Android, `ENRMHeaderCopyButton` on iOS). A quote reserves the code block's header band above its body, so the control never covers quote text at any font size. On web, code blocks use `HighlightedCodeBlock` through the library's `renderers.codeBlock` override, and quotes use `WebBlockquote` through `renderers.blockquote`. Both use `BlockCopyButton`. On compact layouts the control is always visible, so the web quote reserves a band above its body, as native does. On wide layouts the control appears on hover or focus, so the quote keeps a right gutter instead; a band there would leave an empty strip above every quote.

A quote copies its body without the `>` markers, with its nested Markdown, and reads the content at the time of the press, so a streaming quote copies what it shows. A nested quote or code block keeps its own control. Web quote copy uses the same two clipboard flavors as selection copy: `text/plain` is unescaped Markdown and `text/html` is rendered from escaped Markdown. A rendered Mermaid diagram copies as its fence because its wrapper carries the fence source. Native quote copy serializes the quote's parsed Markdown, so a workspace image copies as its cached file URL, as native selection copy does; native has no map back to the workspace path. A native Mermaid diagram in a quote renders outside it, so each quote fragment copies only its own text. Admonitions get no control: web renders them with a separate library renderer. On web an admonition inside a copied quote copies as its `> [!TYPE]` source; the fork marks the box and its generated title for this. Selection copy keeps the text it shows, because the cloned range cannot tell a whole callout from part of one. On native, quotes inside list items get no control, because they render as text spans in the item. Web renders them as blocks, so they get one.
