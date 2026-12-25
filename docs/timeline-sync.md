# Timeline sync

Agent chat delivery has two paths:

1. **Live stream** — `agent_stream` WebSocket messages for immediacy. These may be delta-shaped lifecycle updates.
2. **Authoritative history** — `fetch_agent_timeline_request` for correctness. This always returns full projected timeline items, never lifecycle deltas.

The daemon owns every agent's history (Paseo #11410). It keeps projected rows in the
[daemon database](data-model.md#daemon-database), one history per agent plus one per provider
child, behind the timeline owner in `packages/server/src/server/agent/timeline/`. Each source
event advances the stream sequence, then replaces the previous tool state or merges into the
current text item, in the same commit. Intermediate payloads are never stored. A streamed text
chunk is stored beside its row (`timeline_text`), so a long reply never rewrites its earlier text.

## Where history comes from

- **Live turns** are written as they stream. A restart, a provider switch (spec 40) or a closed
  chat keeps them, epoch included, so cursors and cached ranges a client holds stay valid.
- **Provider history is imported once.** An agent resumed without a stored history gets an empty
  one marked pending (`timeline_provider_history_pending`); its first history read replays the
  provider's transcript into it and clears the mark in one transaction. A restart before that
  commit imports again; after it, the provider's history is never replayed into it.
- **Reload agent** keeps the stored history and appends what the provider's history has after it
  (the chat was continued in the provider's own CLI). It compares prompts by provider id and text
  (`planProviderHistory`); any mismatch is logged as `agent.provider_history.diverged` and changes
  nothing. Reload reopens the session with its history replay kept, because a session opened over
  a held history drops it and Claude replays its transcript only once per session.
- **A conversation rewind** still rebuilds the history from the provider's, as a new epoch
  (`timeline_replacement`). The storage also holds Paseo's retirement rewind (`retire`,
  `timeline_retirements`); JAgentDesk does not use it yet, so fetch results carry no retirements.
- **Internal agents** keep their history in memory only and leave nothing on disk; only the 16
  most recently closed ones stay (`MAX_RETAINED_CLOSED_TIMELINES`).
- **v0.12.10 snapshots** (`agent-timelines/{agentId}.json`) are imported into the database at
  the first start, before any agent loads, one transaction per agent; a file is deleted only after
  its import committed, and a file that cannot be read or imported stays where it is
  (`agent-timeline-snapshot-import.ts`). An imported history keeps the provider history version
  its snapshot named and is trusted only while the provider still reports it: the first load
  checks it, and a changed version replays the provider history as a stale snapshot did.
- Claude does not parse its transcript at resume. It reads it on the first import, turn or
  rewind; when the daemon already holds the history, that read only indexes turns and drops
  the replay (`discardHistoryReplay`).
- An `after` cursor ahead of the stored history (lost commits, a restored database) is a gap and
  gets a fresh tail, so the client does not drop new rows.

The invariants are:

> A continuously subscribed client applies every committed row in order. Opening or resuming an
> agent establishes the daemon's current tail in one bounded request, with older history reachable
> through backward pagination.

Tool output is bounded before it enters either delivery path. Canonical shell tool output is sliced
to 64 KiB, and the timeline owner stores every row within the item budget, so stored rows and live
stream events carry the same bounded item.
Provider history hydration applies the same rule so reopening an agent cannot restore an oversized
tool payload.

## Resident chats

Hidden chats keep their timeline in memory so switching back needs no fetch, but only the most
recently shown ones: at most 16 (`RESIDENT_HIDDEN_TIMELINE_CAP`) holding at most 100 million
characters of text together (`RESIDENT_HIDDEN_TIMELINE_TEXT_BUDGET`, both in
`packages/app/src/timeline/viewed-timeline-sync.ts`). The most recently hidden chat always stays,
whatever its size. The text bound exists because a tail page carries the whole last turn: a
finished turn of 5,000 tool calls comes back whole, each row up to 64K characters of output, so
sixteen hidden long chats held gigabytes of renderer memory. The budget fits the ten long chats of
the open cycle (`docs/perf/README.md`), so their reopen stays resident. Text is measured once per
row (`resident-timeline-size.ts`).

A chat pushed past either bound is released like a hidden archived chat; showing it again paints
it from the replica cache and catches up from its cursor, which for a long chat means fetching and
hydrating its whole last turn again. A chat with an unacknowledged message stays resident. A chat
that was never shown in this session, such as the one restored at startup, is not counted.

A hidden chat that is still mounted (a desktop pane keeps eight tabs, a workspace deck three
workspaces) draws the transcript it last showed and so holds its rows on its own. Once its timeline
is released, `ResidentChatGate` (`packages/app/src/panels/resident-chat-gate.tsx`) unmounts it;
the bounds above therefore bound what mounted tabs hold too.

## Presence is not delivery

Client heartbeat reports presence:

- device type
- app visibility
- focused agent
- last activity time

Heartbeat is used for notification routing. It must not be used as a correctness gate for `agent_stream` delivery. A stale mobile focus heartbeat may affect whether the user gets notified; it must not make timeline rows disappear from the live stream.

Completed-turn metrics belong to the footer's source row (last assistant message,
otherwise the last tool). Keep that attribution through projection, cache reload,
and history replay so a fetch agrees with the live completion. Provider session
metrics stay on the agent record; they do not bill the Insights usage ledger.

## Gap recovery is paged but complete

Large unbounded timeline responses can exceed WebSocket frame limits, so catch-up uses bounded pages. Bounded does not mean partial.

Page limits are projected-item targets. A tool call lifecycle is one projected item even if it spans many source sequence numbers, and assistant/reasoning chunks are merged before counting. The response carries `seqStart`, `seqEnd`, `sourceSeqRanges`, and `collapsed` so clients can advance sequence cursors without rendering delta rows.

When live delivery detects a sequence gap, the app fetches `direction: "after"`. If the daemon
responds with `hasNewer: true`, the app immediately fetches the next page from `endCursor`. Gap
recovery is complete only when `hasNewer: false`.

A live row whose epoch differs from the local cursor is a rewind or replacement this client never
saw as an invalidation. The app recovers like a gap: it asks `after` its own cursor, and the daemon
answers that stale epoch with a reset tail. Dropping the rows instead would leave the chat on
pre-rewind history while the new epoch streams.

Initialization timeouts guard lack of catch-up progress, not the full multi-page sync. A successful page that queues the next `after` page refreshes the watchdog.

Opening or resuming an agent is bounded. A chat without a cursor fetches the latest tail page. A
chat with one asks for one `after` page from it; if that page reports `hasNewer`, the app installs
the latest tail as a replacement (`fetchLatestTail`, read as `reset`) instead of replaying every
missed page. Older history, including what the replacement skipped, stays user-driven by scrolling
upward. A retry of a failed resume keeps this bound; only live gap recovery pages until current.

Background retries are silent. The Retry the user presses in the sync-error callout owns its pending
state: `retrying` is a status the sync model publishes, not a React boolean, so the button shows
"Retrying…" while the attempt runs and the callout returns to `error` when it fails.

Do not page a resume to the head. After hours on another device the backlog is dozens of serial
pages: over the relay the chat sits short of its end until the last one lands, and the native list
takes all of it as one large append. The 0.7.2 merge dropped this bound once.

A catch-up parked behind another (a gap found while a tail runs) starts after the rows applied
meanwhile (`planTimelineCatchUpPastApplied`), so it does not page through rows the chat already holds.

Reaching the history-start threshold loads one older page and preserves the visible content anchor.
Cursor progress does not trigger another page. The user must leave and return to the threshold unless
the anchored page still leaves the viewport at history start, as with short or compacted content; in
that case pagination continues as one loading operation until the page fills the viewport or history
is exhausted.

## Durable item anchors

Provider message IDs are not guaranteed for every displayed item. JAgentDesk-generated system errors are one example. Rendered item indices are not durable either because pagination and projection can merge source rows.

Actions that address a point in chat history, such as Fork, use the daemon timeline `epoch` plus the projected item's `seqEnd`. The app carries that position on the rendered assistant item for both live and fetched history. When adjacent projected chunks merge, the merged item retains the newer chunk's position.

The daemon validates the epoch and locates the projected item at the selected position. A fork
into a tab of the same workspace is native (`agent.fork.request`, gated on
`features.agentNativeFork`): the provider copies its own conversation up to that point
(`AgentSession.forkConversation`; Claude forks the transcript before the next turn's user message)
and a new agent resumes the copy with `historyPrimed`, so nothing is replayed into a prompt or into
the new timeline. The fork's only row is a `jagentdesk`/`fork-origin` plugin item that names the
parent and the position; the app pages the parent's history from the parent agent when the user
opens it. That durable row also keeps a later load from hydrating the forked transcript.

Providers without `forkConversation` answer `native_fork_unavailable`, and a fork into a new
workspace runs in another checkout a provider session cannot move to. Both keep the seeded draft:
`agent.fork_context.request` curates projected items through the checkpoint into a chat-history
attachment (at most 100 000 characters, newest kept). It copies only user, assistant and tool-call
rows, so a plugin card updated later never blocks a checkpoint, and a tool call that changed after
the checkpoint is copied as still running.

## Resume behavior

Opening, reconnecting, or revisiting after selective-delivery grace catches up within the bound
above. Focus alone does not mutate timeline state; the tail response is compared with the local
authoritative range first.

- The same epoch and `window.maxSeq` is an exact display no-op. The app advances synchronization
  bookkeeping without replacing timeline arrays, preserving an upward-scrolled viewport.
- When the page overlaps or is adjacent to the local end cursor, only projected items newer than
  that cursor are applied. Already-covered rows are not replayed.
- A true middle gap, epoch change, or rewind atomically replaces stale canonical history with the
  latest tail. The replacement reconciles positioned live rows beyond its coverage and unresolved
  local submissions; it never retains two discontiguous canonical ranges.

The installed tail carries `hasOlder`, so history skipped by a replacement remains reachable through
ordinary backward pagination. A backward page is accepted only when it is adjacent to the current
history start; a response requested from a pre-replacement range is stale and is discarded.

## Provider child history

Child transcripts use the same projected-page reconciliation as the main conversation. The client
retains rendered items and sequence cursors. Pagination uses the projected display anchor; live
updates advance the source cursor without moving tools.

A child keeps streamed rows only while a pane shows it (a pane behind another tab does not), plus the 16 most recently closed ones so
reopening paints at once. Rows that stream past the history read so far, because its page is still
on its way, are held (at most 200, one copy of each tool call's output) and applied on top of the
page when it lands. Without that, a page overtaken by a fast child leaves a gap, and every gap reads
the page again.

Clients advertising `selective_subagent_timeline` receive live rows only of the children named in
`agent.provider_subagents.timeline.set_subscription.request`, which replaces the whole set. Names,
statuses and removals reach every client. There is no grace period, and a reconnect starts empty. An
app on a host without `features.selectiveSubagentTimeline` drops the rows of children no pane shows.

Clients advertising `projected_subagent_timeline` receive child streams and projected fetches.
Updated clients require `features.projectedSubagentTimeline` for child history; older hosts show
an update-host notice for that pane.
Older clients retain child names/status and receive an upgrade message when opening a child
conversation. This gate affects only the child transcript; it does not gate the connection,
main conversation, or current-context forks. A legacy `canonical` root request still receives
projected items.

## Client replica lifetime

The host runtime owns each session replica for as long as the host remains registered. React
providers attach message handlers and UI integrations to that replica, but mounting or unmounting a
provider must not create or clear it. A provider can remount during Fast Refresh or ordinary UI
recomposition while the runtime still owns the same directory snapshot and timeline cursors.

The viewed-timeline owner also owns how long a transcript stays in memory. An active agent's
transcript stays resident while its chat is hidden, so switching back to it needs no fetch. An
archived agent's transcript stays resident only while its chat is shown, for example when it is
opened from History. When an agent is archived, or the active list drops it because its workspace
was archived, the owner releases the transcript unless the chat is shown. It also releases the
transcript when the chat stops being shown. A released chat forgets its cache load. When it is
shown again, it reads the replica cache and catches up again. A history page, live event, or cache
read that arrives after the release is dropped.

The active-list reconciliation does not release transcripts itself. An archived agent's fresh
history response can arrive before the active-list response that omits it, while the chat is
open in History. Clearing history there would discard rows the user is reading.

An agent counts as archived when the active list omits it, when its row has an archive timestamp,
or when the workspace list omits its workspace. The workspace check matters because a workspace
archive can complete while one of its agents keeps a row with no archive timestamp. Until a list
first hydrates, it marks no agent as archived. Deleting the agent clears the transcript.

Removing the host from the registry is the destructive boundary: it stops the runtime and clears the
session and host-scoped setup state together.

The durable replica cache ([data-model.md](data-model.md#offline-replica)) is a display cache, not
a synchronization checkpoint. Each chat record keeps the latest canonical items. It stores the
canonical range (epoch, start and end sequence) and older-history availability only when the stored
items cover that range losslessly; otherwise it stores items with no range. It never stores a sync
generation or an authority status.

Restoring that cache produces a painted timeline: the items render immediately, but the timeline is
not synchronized until the daemon confirms it through the freshness check or authoritative catch-up.
A restored range only tells that request where the cache ends. Live rows received between cache
paint and the daemon's answer stay in the separate live head, do not advance a cursor or trigger gap
recovery, and are reconciled with the authoritative response and subsequent catch-up.

Every daemon-derived live item carries its timeline epoch and sequence position. Bootstrap
replacement keeps only positioned rows newer than the page it installs, while unresolved local
user presentations identify themselves by having client identity without a timeline position. This
prevents a page from duplicating rows it already covers without coupling display continuity to the
shorter-lived submission registry. Unreconciled local presentations are not persisted in the durable
replica cache.

## Selective and legacy delivery

The app chooses one delivery policy from `server_info.features.selectiveAgentTimeline`:

- Selective daemons receive the union of agents visible in every pane. Additions subscribe and
  catch up immediately. Every visibility-driven removal, including app backgrounding, stays
  subscribed for a 30-second grace period so brief tab, pane, route, and app switches do not repeatedly
  unsubscribe and catch up. Losing window keyboard focus does not make a selected pane invisible.
  Disconnecting and disposal clear pending grace because the subscription itself no longer exists.
  After grace has expired, revisiting a retained timeline displays its cached state immediately and
  authoritative catch-up advances it to the current tail.
- Legacy daemons keep globally streaming agent timelines. Visibility still triggers the existing
  authoritative catch-up, but the app does not issue selective-subscription RPCs.

This policy is owned by `viewed-timeline-sync.ts`; downstream reducers do not branch on daemon
version.

## Freshness checks

A daemon advertising `timelineFreshnessCheck` compares each subscribed chat's cursor with the
head of its loaded projection. It attaches delivery before comparing, so a concurrent append
is either included in the answer or delivered live. Unloaded agents answer `behind` without
loading a provider. A `current` answer includes the agent snapshot and settles the cached
range without fetching history.

Opening a chat stays quiet for 500 ms after sending the freshness request; cache restoration
does not consume that delay. A resume on a still-connected socket stays quiet until the answer.
A reconnect stays reconnecting until the answer. A `behind` answer starts visible catch-up. A held running footer settles with the messages or the current
answer; directory status alone does not settle it. Subscription replacement keeps the existing
source route attached throughout the request.

## Projected pages reconcile with live presentation

A projected page is canonical state, not a sequence of live deltas. One projected item can overlap
rows already received live—for example, a tool call retained at its original display position while
its completion advances `seqEnd`, followed by a merged assistant message. The app uses
`sourceSeqRanges` to replace overlapping assistant and reasoning projections before applying the
remaining page through the existing stream reducer. It must not append full projected text to a
live prefix.

Every path that sends a message to an agent — composer send, dictation accept-and-send, queued
send-now, and the automatic queue drain in `HostRuntime` — goes through
`dispatchComposerAgentMessage` with a submission writer. There is no second transport for the same
product action: calling `client.sendAgentMessage` directly skips the submitted row and the pending
footer, and permanently drops attachments because the daemon does not echo them back.

A submitted prompt is one `UserMessageItem` row. That row is the authoritative local presentation:
its stable identity, text, timestamp, images, and attachments do not change when the provider
acknowledges it. Submission lifecycle is a separate record keyed by agent, not another row shape.
The transaction registry records two independent settlement facts: canonical acknowledgement and RPC
settlement. Canonical acknowledgement retires optimistic activity immediately. When both facts are
known, whichever arrives second deletes the record. A canonical acknowledgement that arrives first
prevents a later transport error from rolling back a prompt already observed.

The daemon's accepted response waits for the correlated run start and guarantees that the canonical
submitted row has been recorded. It publishes the accepted turn's liveness before that row, so the
client applies authoritative activity before canonical acknowledgement retires optimistic activity.
Timeline render batching does not delay lifecycle application. Directory status never settles a
submission. Overlapping sends settle independently rather than collapsing to one newest pending
message.

Daemons advertising `server_info.features.canonicalSubmittedPrompts` guarantee that every accepted
prompt carrying a client message id is recorded and streamed as a canonical `user_message` with that
same id. This includes daemon-handled commands that do not allocate a foreground turn; their submitted
row is recorded before handler output. The app tracks submission transactions only for hosts with this
capability. Older hosts keep the shipped untracked optimistic-row behavior and roll that row back on RPC
rejection.

Turn activity has one client-side replica. Lifecycle events can attach `turnId`, and agent snapshots can
expose `activeTurn: { turnId, startedAt } | null`. An identified terminal cannot close a different
identified turn; an unnamed legacy terminal can close the current turn. Snapshots, stream events,
cancellation requests, and every visible surface update the same per-agent record. The snapshot covers
both user-started foreground turns and autonomous provider turns;
foreground control ownership remains a separate daemon concern. Cancellation request identity is stored
with that record rather than in a React component, so an old request cannot clear a newer one. Submissions
remain a separate pre-turn registry and retire on canonical acknowledgement.

The compatibility boundary for older daemons is snapshot normalization: running/idle status becomes an
anonymous active turn or idle state once, and downstream code consumes the same activity shape. The app
does not combine anonymous lifecycle events, timestamps, timeline rows, and resume coverage to infer a
second running state. Disconnect and replica removal remain destructive close boundaries. Elapsed time
comes only from turn liveness, never from submission records or whichever timeline rows happen to be
mounted.

The daemon records one canonical submitted user row at acceptance. Its wire `messageId` is the
submission's `clientMessageId`, so the row is born with its final identity and remains immutable on
the wire. A correlated provider echo records the provider's native identity internally without
dispatching another timeline event. Rewind resolves the wire identity to that provider identity at
the provider boundary. Daemon-handled prompts follow the same identity rule.

Content matching is limited to the dated compatibility path for daemon timelines created before
that field existed. Canonical ingestion may match only an explicit unreconciled local candidate;
the draft-create handoff is the one boundary that also permits the legacy canonical twin to have
arrived first. Generic reducers and consumers do not reimplement message identity matching.

Ordinary bootstrap, same-epoch reset, and catch-up replacement preserve unmatched locally submitted
rows because a provider may never echo them. A known epoch change or rewind replaces history and
drops acknowledged local rows omitted by the new canonical epoch; every transaction not yet
acknowledged by the provider, and no other local row, crosses that destructive boundary. A cold
reset without an existing epoch is destructive because the client has no continuity anchor.

Tail rows are positioned history, so an unmatched local presentation is appended after the
canonical replacement rather than ordered by timestamps from different machines. The head is a
live overlay: cursorless items stay there during continuity replacement until canonical positions
arrive, while a destructive replacement retains only active submission transactions.

Canonical replacement owns both timeline lanes. A matching local row keeps its presentation ID and
payload while taking the canonical row's ordered position. If a live assistant head is the
canonical assistant prefix, it stays in the head lane. No row may be returned in both lanes.

## Relevant code

- Server live stream forwarding: `packages/server/src/server/session.ts`
- App sync planning: `packages/app/src/timeline/timeline-sync-plan.ts`
- App viewed-agent synchronization: `packages/app/src/timeline/viewed-timeline-sync.ts`
- App stream/timeline reducer: `packages/app/src/timeline/session-stream-reducers.ts`
- Session wiring: `packages/app/src/contexts/session-context.tsx`
