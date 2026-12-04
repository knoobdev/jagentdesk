# Agent stream performance

How assistant text gets from a provider to the screen, and why it is paced on the way. Read this before changing `packages/server/src/server/agent/agent-stream-coalescer.ts`, the reducer queue in `packages/app/src/timeline/session-stream-reducers.ts`, or the reveal in `packages/app/src/hooks/use-revealed-text.ts`.

For terminal output, which is a separate pipeline with separate budgets, see [terminal-performance.md](terminal-performance.md).

## The pipeline

```
provider deltas (every provider streams incrementally)
  → AgentStreamCoalescer (daemon, leading + trailing, ≤1 message per 60ms per agent)
  → recordTimeline: one canonical row per flushed item
  → agent_stream ws message
  → reducer queue (app, one commit per 48 ms) → session store
  → paced reveal (app, per assistant/reasoning item) → shared Markdown renderer → paint
```

Every provider delivers incremental text, so there is no provider that needs special handling: Claude via `includePartialMessages`, Codex via `agent_message_delta`, ACP agents via `agent_message_chunk`, Pi and OMP via `text_delta`.

## Why the reveal is paced

Arrival is lumpy and there is no fixing that at the source. A 60ms coalescing window carries however many characters the model produced in those 60ms, which swings by an order of magnitude within a single turn. Painting each delta as it lands makes the size of those lumps visible, and that is what reads as jagged.

So arrival sets a _target_ and the reveal rate is derived from the backlog instead. A burst makes the text catch up faster; it does not make the text jump. Shrinking the coalescing window does not fix this — it makes the lumps smaller and more frequent, at the cost of message rate on a daemon loop that already contends with terminal frames and per-message relay encryption.

## Invariants

- **The coalescer is leading + trailing.** The first delta after an idle window flushes synchronously; only the rest of the burst waits for the trailing timer. Reverting to trailing-only adds a full window to the first character of every turn. Same shape and the same reason as `TerminalOutputCoalescer`.
- **The leading flush adds a canonical row, and that is fine.** A burst's first chunk lands as its own timeline row. `mergeAssistantChunks` / `mergeReasoningChunks` in `timeline-projection.ts` join contiguous same-turn rows, and clients read the projected timeline, so history is unaffected. Tests that assert on raw rows have to account for the extra row; tests that assert on what a client sees do not.
- **The store holds the full text; only the rendered slice is paced.** Copy, selection, the chat outline, and scroll geometry all read the same string the user can see. Pacing the store instead would leave the bottom anchor chasing a content height that is ahead of the reveal.
- **First sight of a text is revealed whole.** Only growth is paced. This is what makes history hydration, timeline replay, a virtualized row remounting on scroll, and an already-finished message all render complete on first paint without a special case for each.
- **Leaving `phase: "streaming"` snaps the reveal.** A completed turn must never be left holding characters. `layoutStream` sets the phase, so anything outside the live head with an active turn is already complete.
- **A reveal step commits inside the frame that computed it.** On web `useRevealedText` commits each step with `flushSync` in its animation-frame callback, asks for the next frame by timer about 6 ms before it is due, and treats a frame within 1 ms of the 60 Hz grid as due. The chat's content `MutationObserver` scrolls to the bottom without a next-frame follow-up. Left to the scheduler, a commit lands after its frame and the browser draws another frame to paint it; together with polling every display frame, that held a 120 Hz display at 120 main frames a second for a 60 Hz reveal ([v0.12.11-perf7.md](perf/v0.12.11-perf7.md)). Anything that adds a `requestAnimationFrame` per reveal step undoes this.
- **The reducer queue commits on a 48 ms timer** (`scheduleAgentStreamReducerFlush`), so the store keeps advancing in a hidden tab. Paseo races a frame callback against that timer (Paseo #3612); the Paseo 0.7.2 merge (`250967392`) dropped the frame callback. Its commits are therefore not aligned with reveal frames, and each one paints in a frame of its own. Restoring the race commits on every incoming message (about 16 a second instead of 12), so measure B6 before changing it.
- **A history row re-renders only when its item or layout item identity changes.** Native keeps the
  LegendList viewport. Web retains a row's DOM and local state when recent history becomes
  virtualized. `layoutStream` shares unchanged layout items; `useRevisedHistoryRows` replaces items
  whose group, expansion, or breakpoint changed. Add new layout fields to
  `areLayoutItemsEquivalent`, or sharing silently stops.
- **Markdown uses one engine across chat and file previews.** Keep pacing in the reveal hook.
  While streaming, the renderer splits closed blocks from the mutable tail on every platform (see
  [Markdown parsing cost](#markdown-parsing-cost)), and native keeps synchronous updates to
  populated views in the enriched-markdown fork. Web parses new rows synchronously
  after WASM initialization so an empty measurement cannot move the reading anchor.
- **Do not rebrand embedded WASM bytes.** See [the Markdown fork](markdown-renderer.md#the-fork).

## Markdown parsing cost

Both engines reparse their entire `markdown` prop on each update: md4c in C++ on native, md4c in WASM plus a JSON tree on web. Source adaptation adds a full mdast parse for some text, such as any `&`, at about 1 µs per character. Rendering a growing reply whole on each reveal frame therefore makes the reply quadratic to stream.

While streaming, `createStreamingMarkdownSplitter` in `components/markdown/streaming.ts` splits the message into head parts and a tail, on every platform. The tail is the last block and the unfinished line, so list continuation, setext headings, tables and open fences render as they will when complete. Rules that keep the cost per frame flat as the reply grows:

- **Discovery is incremental.** The boundary moves only when a line completes, and each time the splitter parses only the source after the boundary. Blocks before it are closed and need no document context.
- **Head parts are sealed at 2,000 characters.** Each completed block re-renders the head part it lands in. Only the last part grows, so that work stays bounded. A single head would re-render all closed blocks each time a block completes.
- **The first part keeps its React key from the first frame to the completed message.** Completion re-renders it in place instead of remounting it, and the parts share one image occurrence key, so an image keeps its acquisition when its block moves into the head.
- **A part followed by another keeps its trailing block margin** (`allowTrailingMargin`), so the parts are spaced like one text.

Two kinds of source fall back to a growing render, because later source can change how earlier source reads. A link definition can turn an earlier `[label]` into a link, so a message with one renders as one document until it completes. HTML needs its enclosing source, so HTML and every block after it stay in the tail. A single long block also carries its full cost.

Completion renders one view per Mermaid-delimited segment, so native selection crosses prose paragraphs again; while streaming it crosses only within a part. JS reveal remains the pacing source; native opacity animation stays disabled.

## Measuring

- **Reproducing bursty arrival:** the `bursty-stream` model of the dev-only `mock` provider (`packages/server/src/server/agent/providers/mock-load-test-agent.ts`) emits uneven runs of tokens separated by idle gaps. Burst sizes come from a seeded generator, so a run repeats exactly.
- **Rate policy in isolation:** `computeRevealStep` in `packages/app/src/agent-stream/text-reveal.ts` is pure. Setting `TEXT_REVEAL_HORIZON_MS` to 0 paints on arrival, which gives you the unpaced baseline.
- **User-perceived smoothness:** there is no checked-in browser spec. Sample two numbers per frame while a `bursty-stream` agent streams: the coefficient of variation of characters painted per frame (smoothness) and the p95 gap between visible updates (stalls). You need both, because a stalled stream is perfectly smooth.

Measure the **total** length across every `assistant-message` element, not the last one. A turn emits many assistant messages, so the tail element keeps changing identity and its length is not monotonic; sampling only the tail reads those handovers as resets and reports almost no growth.
