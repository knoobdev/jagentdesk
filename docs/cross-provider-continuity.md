# Cross-provider continuity

An agent keeps its id, timeline and workspace when it moves to another provider: by hand from the composer's model menu, by failover when a provider reports a usage limit, or when it starts a child on another provider. The source of truth is spec 40 and ADR-0057 in the spec repo. Code: `packages/server/src/server/agent/session-ledger/` (ledger, handoffs) and `packages/server/src/server/agent/failover/` (failure classification, failover, child providers). The same ledger re-grounds an agent after a compaction and seeds a rollover; see [durable-context.md](durable-context.md).

## Session ledger

The ledger lives next to the agent record as `<agentId>.ledger.json`. `AgentStorage` skips that suffix when it scans records and deletes the file with the record.

Only what the agent writes with `update_session_ledger` (goal, decisions, open items, next step) is stored, each anchored to the timeline seq it was written at. The goal is the task the user is giving the agent now; a new goal replaces the old one. User messages, files, commands, errors and turn answers are read off the timeline whenever a ledger or handoff is built, so they cannot drift from it. User messages are a record of what was asked, never the goal: every renderer lists them newest first with their time, under the note that older ones may already be done. Edited files are diffed against the git `HEAD` the ledger saw at the agent's first turn; `git: null` in the file means the cwd is not a git checkout.

No model is ever called to summarize. The instruction to use the tool is appended to the daemon system prompt only for agents that get JAgentDesk tools.

The Ledger tab (`agent.ledger.get`) is a view, not a handoff: over 16 k tokens (about 64 KB) it keeps the newest entries of each list and is cut like a handoff, with a note at the end. Uncut, a long autonomous agent rendered 4–5 MB of Markdown per read, and phones on the relay sat on "Loading…" and then froze. The tab follows the agent at most once every 5 s, because each read diffs every edited file.

The facts read off the timeline are a fold kept per agent by `LedgerFactsCache` (`session-ledger/ledger-facts-cache.ts`): a read refolds only the rows written or changed since the last one, and an unchanged agent re-renders nothing. Before v0.16.0 every read parsed every row; three open 20 k-row chats on an old app polling the tab blocked the daemon for 3.6 s at a time and peaked at 800 MB of heap. Keep anything that needs one row (last user message, last tool call, prompt anchors) on a single-row query, and anything that needs the facts on the cache, never on `fetch` of the whole timeline. The fold rebuilds from scratch on a new epoch (replaced history), a rewind, a change of cwd, or an edit older than its 2 048-row undo window, and yields to the event loop every 8 ms while it does; `ledger-facts-cache.test.ts` checks it against a full fold over randomized timelines on both backends. A fold holds about 3 MB per 20 k rows, so one nobody has read for a minute is dropped and the next read folds again. Two rules keep it safe: a facts result handed out must never change afterwards (a render awaits git diffs while the next read refolds, so the collector replaces turns and commands instead of editing them), and anything the ledger RPCs read from the timeline is read before their first await, since the agent can be deleted while they wait.

## Switching provider

`AgentManager.switchAgentProvider` records the outgoing provider's native session in the record's `providerSessions` with the timeline seq it last saw. Switching back resumes that session and stages only the delta after that seq; a provider that never ran the agent gets a new session and the full handoff (ledger plus the last three turns), cut to 60 % of the model's context window from the provider snapshot (128 k when the catalog has no size). Cuts go: old command output, old turn answers, large diffs, then the oldest user messages; the goal, the next step and the newest user message are never cut.

The staged text is stored in the ledger as `pendingHandoff`, so it survives a restart, and `startPendingForegroundTurn` prepends it to the next turn whatever path sent the prompt. It is cleared only after the provider accepted the turn.

## Failover

`classifyTurnFailure` reads the provider's error text; no provider tags usage limits today. Add a provider's wording to `USAGE_LIMIT_PATTERNS` with a test case. Auth patterns win over usage patterns because a 401 body can mention rate limits.

Failover runs after the failed turn settles, switches with reason `failover`, and resends the failed turn through `sendPromptToAgent`, so the message appears again in the timeline. A second limit on that resend does not fail over again; the agent gets the usage-limit row instead, whose "Continue with …" calls `agent.failover.continue`.

Testing: no real provider can be made to hit its limit on demand. The `mock` dev provider fails a turn whose prompt contains `emit synthetic usage limit failure` or `emit synthetic network failure`; see `daemon-e2e/cross-provider-failover.real.e2e.test.ts`.

## Child agents on other providers

`create_agent` from an agent always accepts the caller's own provider. With `agents.crossProviderChildren` on, it also accepts entries of `allowed` (an entry with `model: null` allows any model of that provider). With it off, another provider is accepted only when the user's latest message to the parent names it. A child on another provider starts with the parent's goal, the user's messages to it and its files instead of its transcript.
