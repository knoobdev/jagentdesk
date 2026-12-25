# Agent lifecycle

How an agent is created, runs, becomes a subagent, gets archived, and disappears from the UI. The model spans the daemon (lifecycle, archive) and the client (tabs, the subagents track).

## States

```
initializing → idle → running → idle (or error → closed)
                 ↑        │
                 └────────┘  (agent completes a turn, awaits next prompt)
```

Each live agent in `AgentManager` carries a `lastStatus` of `initializing`, `idle`, `running`, or `error`. `closed` is the persisted, resumable state for an agent record that has no live provider runtime. State transitions persist to disk and stream to subscribed clients via WebSocket.

## Restart recovery

Recovery is opt-in: Settings → host → Daemon → **Resume agents after restart**
(`agents.resumeOnStartup`). After restart it sends `agents.resumePrompt` (default
`Resume working.`) only to agents interrupted during a running turn. Idle agents stay dormant. Archived, internal, daemon-owned and archived-workspace agents
are excluded. A slow or unavailable provider holds back only its own agent.

Recovery is best-effort: a crash between clearing intent and dispatch can lose continuation.
Durable local finish subscriptions are reconciled after startup continuation admission. A child's
completion queues a notification that starts a parent turn automatically, including after restart.

## Runtime residency

An unarchived agent may be `closed` without being deleted or archived. Closing releases its provider
processes and subscriptions while retaining its JAgentDesk identity, persistence handle, timeline,
workspace, labels, title, usage, attention, timestamps, and parent relationship. Opening or prompting
the agent runs through `ensureAgentLoaded()`, which resumes the durable provider session under the
same JAgentDesk agent ID. Provider history is not appended again when the canonical timeline is already
primed.

Reading an agent's history (`fetch_agent_timeline`) also resumes a closed agent first, so opening a chat
stays interactive. When the daemon already holds that agent's history, a resume that fails or takes
longer than 5 s (`HISTORY_RESUME_DEADLINE_MS` in `packages/server/src/server/agent/agent-loading.ts`) does
not fail the read: the reply carries the stored history and agent, with the provider error as `lastError`.
A slow resume keeps running and loads the agent when it finishes. Without stored history the resume is
what imports it, so its error still fails the read.

Idle runtimes are released after one hour while their saved conversations remain resumable.
Reopening a runtime starts a fresh idle window without changing sidebar activity timestamps.
Tracked background work, outstanding local finish subscriptions, queued messages, and provider
safety vetoes keep runtimes resident. Claude session crons and `/loop` wakeups are process-local
work and prevent release. OpenCode v2 servers are shared: another session's running execution vetoes
release only when releasing the lease would stop the server, since the server stays up after its
last lease goes. Hosts can disable cleanup live with Settings → host → Daemon → **Release idle agents**
(`agents.idleRuntimeCleanup`). The timer lives in
`packages/server/src/server/agent/idle-runtime-cleanup/`.

### Cancellation

Cancellation changes lifecycle state only after the provider acknowledges the interrupt or emits a terminal turn event. If the interrupt is rejected or times out, the agent remains `running` with its active foreground turn intact. Follow-up actions such as replacement, reload, rewind, and Stop must report that failure instead of accepting work they cannot perform. Synthesizing a local cancellation without provider acknowledgment creates a split-brain session: JAgentDesk accepts a new prompt while the provider still owns the previous foreground turn.

## Relationships

Agents can launch other agents via the agent-scoped `create_agent` MCP tool. Agent-scoped creation is always asynchronous and always stamps `jagentdesk.parent-agent-id`, pointing back at the caller. Omit `workspaceId` to use the caller's workspace, or pass an existing workspace ID returned by `create_workspace`. Placement never changes parentage.

- **Subagents** — exist as part of the creating agent's work, appear in that agent's subagent track, and are archived with it.
- **Detached agents** — stand on their own after an explicit detach transition, do not appear in the former parent's subagent track, and are not archived with it.

Runtime ownership is resolved from explicit workspace ID and caller context, never from `cwd`. Workspace creation is a separate operation with `local | worktree` isolation; agent creation only selects an existing workspace.

Agent-scoped workspace creation records the caller's workspace as `parentWorkspaceId`.
This is informational ancestry for workspace grouping. It does not change placement,
visibility, status, or archive behavior. Archiving a parent workspace preserves its children's
records and parentage. Unscoped creation and existing workspaces have no parent; ancestry is
never inferred from directories, projects, or Git branches.

Users can also detach an existing subagent from the subagents track. Detach is deliberately a manual lifecycle gesture, not an agent-facing MCP tool. It removes the `jagentdesk.parent-agent-id` label only: it does not stop, archive, move, or restart the agent. The agent keeps its current `cwd` and `workspaceId`, leaves the former parent's track, and behaves like a root agent for tab close, workspace activity, and future parent archive.

`notifyOnFinish` defaults to `true` for agent-scoped creation and background prompt follow-ups because most delegated work needs to report back to the creating agent. Set it to `false` only for truly fire-and-forget agents or prompts.

A turn end is not always a settled child. A child can end its turn with work that will start its
next turn by itself: a running turn, queued messages, a pending provider wake-up
(`AgentSession.hasPendingWakeup`: Claude background tasks, task notifications and one-shot
wake-ups), or the child's own outstanding finish subscriptions. Queued finish notices
(`agent-notification`) and turns that finish notices alone started do not count unless a real prompt
is batched or steered into the turn (Paseo #11969); otherwise two agents that wait on each other wake
each other forever. Heartbeats, recurring crons and other daemon background items never count: they
are external triggers, not work the caller waits for.

Every turn end reports `finished` at once (ADR-0081, Paseo #11175), unless the child already sent an
agent message to its caller during that turn and started no tool work after it (Paseo #11583): that
message carried the reply, so a settled watch ends silently and a watch with pending work keeps
following silently. A later turn or tool call clears the mark; errors, permission requests,
cancellations and closes are never suppressed. Children on another host are not covered yet. With
work still pending the
notice says so ("It still has background work that will wake it. You will be notified again…") and
the subscription follows the child: each later turn end reports `finished` again, except a turn that
finish notices alone started, and the child settling with nothing pending sends a final `finished`
and removes the subscription, also when the work drains without another turn. A followed child is
decided again when one of its own watches ends, local or on another host (`onWatchEnded` in
`remote-finish-subscriptions`), and not while it has a turn in flight. A work change that leaves work pending sends nothing. Reporting at
once keeps a dev server or any task that never ends from leaving the caller without the child's
reply. `followingSince` is saved in `finish-subscriptions.json` when following starts, so a restart
keeps following instead of reporting that turn end again. After 24 hours of following the caller
gets a final `finished` with the child's last reply. Children on another host report their first
turn end as a settled `finished`.

## Agent messages

Agent sends and finish notifications default to `steer` (Paseo #11915): the message enters the
running turn without cutting it. On a provider that cannot steer (`AgentManager.canSteer` is false,
ACP agents for example) a `steer` is admitted as `queue`, and a provider that refuses one steer
mid-turn keeps the message queued; neither interrupts the turn. Finish notifications collect for
two quiet seconds before they steer, so parallel completions arrive together. A `queue` message
waits for the running turn to end, including compaction, then collects for two quiet seconds,
capped at ten seconds from the first arrival. Change-request updates queue. Bots and ORC use the
same queue.

The host owns the queue for every sender (Paseo #11424): the app, bots, ORC, MCP and CLI senders,
finish notifications and change-request updates. A message is saved in the
[daemon database](data-model.md#daemon-database) before the
send is acknowledged and leaves it once the provider admitted it, so a restart keeps it. After a
crash, a message that was being handed over when the daemon died is sent again unless the agent's
history already holds it. A shutdown no longer flushes the queue into busy agents; it waits only
for a hand-over in flight. A dispatch that fails for a passing reason (a refused turn start, a run
start that times out, a mode or RPC error) returns the batch to the queue and holds the queue until
the next prompt; only a message that cannot be built at all (a missing local attachment) is dropped. The queue saves text and attachments, not the provider prompt: inline images
become uploaded files, native skills are saved as ids and their invocation is built at delivery,
and a person's queued message gets its memories (spec 41) when it is delivered. A sender's
`beforeDispatch` hook (a bot's typing indicator, a background prompt arming its finish notice) is
not saved; after a restart the restored message is delivered without it.

An agent's `steer` or `interrupt` carries earlier agent-queued messages ahead of it, in admission
order, and leaves a person's queued messages where they are. A person's direct prompt (`steer` or
`interrupt`, the default) runs by itself: the queue stays in the queue track and drains after that
turn. A direct provider switch queues behind the messages meant for the current provider. Stop holds
the queue when it stops a running or starting turn; stopping an idle recipient holds nothing. A held
queue waits for a person's next direct prompt (which reopens it to drain after that turn), a newly
admitted message, or Send now.

A person, plugin or UI action may also send `queue`. It waits behind a running turn like an agent
message but skips the quiet window, so an idle recipient starts at once. Sent alone it reaches the
provider unmarked; batched with agent messages it gets a `kind="user-message"` marker. A client
refuses it before sending when the host lacks `server_info.features.nonAgentMessageQueue`.

### Message format

A delivered message keeps its text first and unescaped and ends with
`\n\n<jagentdesk-message kind="…" message-id="…" … length="N"/>` (ADR-0081). The text at character
0 stays the sender's, so `/compact` from another agent is still a slash command. `length` bounds the
text, so marker syntax inside a body cannot split it, and a batch splits back into its messages by
reading markers from the end. Kinds: `agent-message` (MCP, CLI with `JAGENTDESK_AGENT_ID`, the first
turn of `create_agent`, mentions, ORC), `agent-notification` with `event`, `external-message` with
`sender-id` (Bots connectors, MCP Manager), `change-request-update` with `source-url`, and
`user-message`. A person's prompt gets a marker only in a batch or when it contains
`<jagentdesk-message` or `<jagentdesk-system`.

Provider transcripts from v0.12.8 and earlier hold the v1 envelope
`<jagentdesk-system version="1" …>escaped body</jagentdesk-system>`. History is never rewritten:
`projectAgentMessages` (`agent-messages/envelope.ts`) reads both formats into the same rows
(`COMPAT(leadingJAgentDeskSystemEnvelope)`), and the daemon's system instruction for agents with
JAgentDesk tools names both. The handoff and re-grounding blocks the daemon puts in front of a turn
and the nudge and recitation it puts after it are not part of a message; a bot's context in front of
marked messages is dropped the same way. Schedule fires and forum wakes keep the hidden
`<jagentdesk-system>` envelope.

The projection decides the row. A peer message is an `agent_message` call with `agentMessage`
(sender and text). A notification is `agent_finished`, `agent_errored`, `agent_needs_permission` or
`agent_closed` with `plain_text` detail (child title as `label`, `icon: "bot"`) and keeps its
`agentMessage` too, so apps up to v0.12.8 render it as before and the row still opens the child.
External messages are `external_message` with the sender as `label`. `isTimelineTurnTrigger`
(`packages/protocol/src/timeline-turn.ts`) lists the delivered names that start a turn.

Receipts report the applied behavior and guidance. A provider must acknowledge admission before
messages leave the queue. An unread steer and its carried messages can be lost when its turn is
stopped or interrupted. Follow up with a short steer or interrupt to expedite a queued message;
do not resend its body.

## Background visibility

An agent is effectively background when it or its workspace is background:
`agent.background || workspace.background`. Background controls discovery only. Provider history,
plugin hooks, parentage, finish notifications, archive and restart recovery behave as for any other
agent. Both flags are fixed at creation.

- **Agent.** `create_agent_request.background` marks helpers the user does not watch, such as a
  plugin's classifier or a loop worker. A background agent never raises attention, adds nothing to
  its workspace's status bucket, and stays out of tabs, the parent's subagents track and agent
  lists. A tab opened by ID still works.
- **Workspace.** `background` on workspace creation hides the workspace from the sidebar unless
  **Show background** is on in the sidebar display preferences.
- **Inheritance.** When `background` is omitted, an agent created by a caller agent takes the
  caller's own `background`, and a new workspace takes the caller's effective background
  (`packages/server/src/server/agent/create-agent/intent.ts`). An explicit value always wins,
  except on another host, where what a remote agent creates is always visible
  ([connected hosts](connected-hosts.md#in-the-app)).

`AgentDirectory` (`packages/server/src/server/agent/directory.ts`) owns list visibility. Default
workspace and agent lists exclude background entries; `includeBackground` includes them. Exact-ID
operations bypass the filter. The app replicates inclusively and filters per surface. Clients gate
background workspaces on `features.backgroundWorkspaces` and agent-level background on
`features.backgroundAgents`. Clients without the `background_agents` hello capability get
workspace-only visibility, because older apps auto-open a tab for every root agent.

### Private daemon helpers

Internal agents (`internal: true`), such as the git metadata generator for branch names and commit
messages, are daemon-owned helpers. They are never public: they are excluded from discovery, global
subscriptions, restart recovery, host data export, chat mentions and plugin archive hooks, and they
never raise attention. This lifecycle is separate from background visibility and is not a public
creation option.

## Background work

Background work is provider work that runs outside the foreground turn: background shells and
monitors reported by Claude, Codex, OpenCode, Pi and ACP providers, plus daemon-owned heartbeats and
change-request watches. Each item has a kind, description, start time, and a stop handle when it can
be stopped. Clients list and stop it with `agent.background_work.list.request` and
`agent.background_work.stop.request`, and receive `agent.background_work.update` pushes; the agent
pane shows it per agent (`packages/app/src/background-work/`). Tracked background work keeps the
runtime resident (see [Runtime residency](#runtime-residency)).

The timeline shows "Started in background" and "Background task finished" rows. Claude's own
timeline carries them (the `run_in_background` Bash call and its task notification). For every other
provider the daemon writes them from the inventory (`agent/background-work/timeline.ts`): a row when
an item first appears and one when a live update drops it, with the elapsed time. An inventory
reset (`items: null` on reconnect) is not an end. The rows are `tool_call` items with
`metadata.source: "background_work"`, so old clients show them as plain tool calls.

### Detail and output

`agent.background_work.get_detail.request` returns one item, live or recently ended (status, exit
code, folder, `outputAvailable`), and `agent.background_work.output.subscribe.request` streams its
output as `agent.background_work.output` pushes: the last 256 KiB on open, then at most 64 KiB/s.
Gate both on `features.backgroundWorkOutput` (ADR-0062).

Neither RPC takes a path. A provider attaches one output source to its own item, and the daemon
reads that and the extra sources below:

| Provider | Source                                                                                                                                                                                   |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude   | The file Claude Code names in the Bash result and the task notification, `<tmp>/claude-<uid>/<project>/<session>/tasks/<task>.output`; a Monitor's file is found by session and task id. |
| OpenCode | `shell.output` by byte cursor, polled while someone watches.                                                                                                                             |
| Codex    | None: the app-server has `list`, `terminate` and `clean` for background terminals but no read. The folder comes from the list's `cwd`.                                                   |
| Others   | None.                                                                                                                                                                                    |

A file source is opened only when it resolves inside the provider's own temp folder and is not a
symlink (`agent/background-work/output-stream.ts`). Output never goes into the daemon log.

### Output files, script and the agent's last read

Models often run `cmd > /tmp/x.log 2>&1` or a script that prints nothing, so the provider's output is
empty. The detail's `sources` (gated on `features.backgroundWorkSources`, ADR-0064) add what the
item's own command names, re-derived from the command on every request
(`agent/background-work/command-parse.ts`, `extra-sources.ts`):

- **Redirect files**: `>`, `>>`, `1>`, `2>`, `&>`, `| tee [-a]`, also inside `sh -c` / `bash -lc`.
  `output.subscribe` follows one by `sourceId` (`redirect:<n>`), waiting for the file while the work
  runs.
- **Script**: the file an interpreter (`sh`, `bash`, `zsh`, `fish`, `node`, `python`, `ruby`, `bun`,
  `deno run`) or `./x.sh` runs; the first 64 KiB goes inline in the detail.
- **Last read**: the agent's latest `cat`/`tail`/`head`/`less` or read-file call on a redirect file
  after the work started, taken from its own timeline.

The command reader takes literal words only. A word with a variable, glob or brace is skipped; command
substitution, a subshell or a here-doc drops the whole command. A path counts only inside the
agent's folder or a system temp folder and never matches a secret pattern (`.env*`, `*.pem`, `*.key`,
`id_*`, `.ssh/`, `.aws/`, `.config/gh/`, `.gnupg/`, `.netrc`, keychains). The file is opened with
`O_NOFOLLOW | O_NONBLOCK` and checked again after opening (regular file, real path still inside, same
inode), so a symlink out, a FIFO or a device gets no source. This works for every provider that
reports the command, Codex included.

### Activity: process tree and milestones

The detail's "Activity" tab (gated on `features.backgroundWorkActivity`, ADR-0068) subscribes with
`agent.background_work.activity.subscribe`. Code: `agent/background-work/activity/`.

- **Root process.** The pid the provider reports for the item wins. No provider reports one today
  (Codex's `processId` is not an OS pid), so the root is the topmost process that holds the item's
  output or redirect file open and descends from the agent's own provider process. Each session
  reports that process through `providerProcessIds()` (Claude, Codex, ACP; the test fake reports the
  daemon). A session without it gets "Process details aren't available". Writers are found with
  `lsof -a -p <pids>` on macOS and `/proc/<pid>/fd` on Linux, and only among the provider's
  descendants. Windows has no tree.
- **Sampling** runs every 2 s and only while a viewer is subscribed. Each sample reads one
  `ps -A -o pid=,ppid=` table, then names, command lines and usage for the tree's own pids only.
  CPU comes from cputime deltas, because Linux `%cpu` is a lifetime average.
- **Shells exec.** `sh -c "npm test > t.log"` shows as `npm → …` with no `sh` card: bash and dash
  exec into a single simple command, and so does npm's own `sh -c`.
- **Exited and Waiting.** A process that leaves the table stays in the tree as exited. The root
  takes the task's exit code. A running process reads as Waiting after 30 s with no CPU, start or
  exit anywhere under it. `ps` shows `(node)` for an exiting process, so the last real command line
  stays on its card.
- **Finished trees.** When a task ends while someone watches, the daemon keeps its last tree in
  memory (100 tasks). A later viewer sees the tree without any sampling. A task nobody watched has
  milestones but no tree.
- **Command lines** are masked (`--token x`, `KEY=x`, URL credentials, auth headers, known token
  shapes), the home folder shows as `~`, and each is cut to 200 characters.
- **Milestones** come from the provider output and redirect files, parsed without a model:
  - progress: `N/M` next to a unit word, `[N/M]`, `Step N of M`, a leading `NN%`, pytest's `[ NN%]`;
  - test summaries: jest, vitest, pytest, cargo, go, mocha, node --test;
  - webpack, vite and npm result lines;
  - the first error line;
  - a phase (install, build, test, lint) for each running command that matches one.

  The daemon sends structured milestones (`kind` and counts); the app writes the words, so they
  are translated.

On web, Unistyles hands stylesheets CSS variables, so the canvas tints colours with `color-mix()`
there (`activity/tint.ts`). `withUnistyles` wraps a component in a `display: contents` div, which
is invalid inside `<svg>`, so the connector SVG is themed as one layer.

## Archive

Archive is a **soft delete**: the agent record stays on disk with `archivedAt` set, the runtime is closed, and the agent disappears from active lists. Archive is **global** — it lives on the server and propagates to every connected client.

Archive sets `archivedAt`, invokes the provider's native archive hook, and cascades to managed
children.

`create_agent_request` can opt an agent into `autoArchive`. In that mode the daemon archives the agent after the first terminal turn event (`turn_completed`, `turn_failed`, or `turn_canceled`). When the agent owns an isolated workspace, auto-archive archives that workspace too; the managed worktree is removed when its final workspace reference is gone.

Archiving runs through `AgentManager.archiveAgent` (`packages/server/src/server/agent/agent-manager.ts`):

1. Snapshot the current session into the registry
2. Set `archivedAt` and normalize `lastStatus` away from `running`/`initializing`
3. Notify subscribers
4. Close the runtime (kills the process if still running)
5. **Cascade-archive children** — any agent whose `jagentdesk.parent-agent-id` label matches the archived agent gets archived too, recursively

Cascade keeps subagents from outliving their parent.

Workspace archive is a separate lifecycle. Archiving or removing a worktree can close a surviving
agent record without setting the agent's `archivedAt`, while its `workspaceId` still points at the
archived workspace. History navigation must not infer workspace lifecycle from `agent.archivedAt`
or mutate either lifecycle. The workspace route asks the daemon for authoritative recovery state;
only the route's explicit Unarchive or Restore action changes the archived workspace.

Workspace **Unarchive**, **Restore**, Undo, and reopening the directory recover the agents closed by
that workspace archive, including after a daemon restart. Agents archived individually beforehand
stay archived. A failed worktree recreation or workspace record write leaves agents archived for retry.
Each recovered agent runs the provider's native unarchive hook before interactive resume and history
hydration. History navigation alone preserves both archive states.

The archive toast offers Undo for eight seconds, with Cmd/Ctrl+Z outside text fields and terminals.
The archive shortcut itself never fires from a text field or terminal: Cmd/Ctrl+Shift+Backspace
is also a text-editing chord. Bindings marked `destructive` in
`packages/app/src/core-actions/internal/bindings.ts` keep that guard when the user rebinds them
([Keyboard shortcuts](keyboard-shortcuts.md#bindings)).
The daemon serializes archive and undo per workspace across connections. Tabs and layout survive
until the undo window closes; a canceled archive keeps them.

Provider session connection owns every process it spawns until the session is registered with
`AgentManager`. If initialization, persisted-session resume, or initial history hydration fails,
`connect()` must dispose that process before rethrowing; the manager cannot clean up a session it never
received.

## Tabs vs archive

These are two distinct concepts that used to be conflated:

| Concept                    | Scope      | Triggers                   |
| -------------------------- | ---------- | -------------------------- |
| **Tab** (workspace layout) | Per-client | User opens/closes a view   |
| **Archive** (lifecycle)    | Global     | Explicit lifecycle gesture |

Closing a tab on a **root agent** still archives — the tab is the agent's home, so closing it means "I'm done with this agent." A confirm dialog protects against archiving a running agent by accident.

Closing a tab on a **subagent** (any agent with `parentAgentId`) is **layout-only**. The agent stays unarchived and stays in its parent's track. The user can re-open the tab from the track at any time. This is implemented in `handleCloseAgentTab` (`packages/app/src/screens/workspace/workspace-screen.tsx`).

The asymmetry is intentional: a subagent's persistent relationship lives in the parent's track. Same-workspace subagents are not auto-opened as tabs; the user opens one from that track when needed. A cross-workspace subagent is also auto-opened as a tab in its own workspace so opening that workspace does not appear empty. It remains in the parent's track until it is actually detached.

## Workspace activity

Agent lifecycle status stays literal: a parent agent is `idle` when its own turn is idle, even if a child is running.

Workspace status is an aggregate activity signal computed **per `workspaceId`**. Ownership is never derived from `cwd` — many workspaces may share one directory, and same-`cwd` siblings do not clump under one status. Root agents and cross-workspace subagents contribute their normal state bucket to their own workspace. Same-workspace descendants contribute `running` to the nearest ancestor in that workspace; their non-running attention, permission, and error states stay in the parent's subagents track. This makes a cross-workspace subagent behave like a detached agent for workspace visibility and status without removing its parent relationship.

Running provider-native subagents contribute `running` to the workspace owned by their parent agent. Their completed, failed, and canceled states stay in the parent's subagents track.

Only the parent's current runtime makes a provider child running. A child's stored status is the last report about it, and that report can come from provider history or from a runtime an earlier daemon ran, so a stored `running` child does not make the workspace running or keep the parent's runtime alive. It counts again once the live session reports it running. Closing a runtime cancels the children that runtime reported running; children it never reported keep their stored status.

A provider child the provider no longer serves is ended, not an error for the parent. For OpenCode this is
a typed session-not-found error or a non-HTML 404/410 on one of the child's session routes: a running child
becomes `canceled`, a finished one keeps its status, its history stays, and it is not reconciled again for
the life of that session. Its siblings still reconcile, and the parent resumes normally.

A finished or failed workspace can be marked unread after it has been reviewed. The daemon restores
attention on its newest eligible workspace-root agent, `error` for an agent whose lifecycle is
`error` and `finished` otherwise, without sending a new notification. Opening a workspace restores
its selected tab; attention on another agent remains unread until that agent is focused or the
workspace is explicitly marked read.

Attention is set by the agent finishing or failing and acknowledged by deliberate focus or
interaction with its chat, including repeat clicks in an already focused pane. A completion
arriving while focused stays unread until the next interaction; leaving does not acknowledge it. Loading an agent's runtime is
neither, so resuming carries the stored attention and the stored last-activity time through
untouched. Forging either makes a background resume look like the user read a workspace and like the
agent worked in it just now, which rewrites the sidebar timestamp permanently — persisted
`updatedAt` is what workspace `statusEnteredAt` is re-derived from on the next daemon start.

The `failed` bucket follows unread `error` attention, not lifecycle status. An agent stays `error`
until its next turn starts, so reading the chat dismisses the red dot the same way it dismisses the
green one. For the same reason every new failure raises `error` attention, including a failed reload
that leaves the lifecycle at `error`, and replaces unread `finished` attention; otherwise the failed
agent would show the green dot or none. Subagents track marks are the exception: they follow the
child's lifecycle, because the track is where a failed child stays visible.

## The queue track

The queue track is the list above the composer of the messages the host holds for the open agent
(`packages/app/src/composer/queue/`). One list covers every sender, in the order the host sends
them: your queued prompts, agent messages, finish notifications, and change-request updates.

The host owns the [queue](#agent-messages). `packages/app/src/agent-queue/` reads it as the open
agent's `agent.queue` synced collection through `packages/app/src/sync/`, subscribed while the
agent's panel is visible. A hidden panel keeps its last rows and releases the subscription. When you
return or the host reconnects, the client sends its cursor and gets back only the rows added,
changed, or removed since. A queued message therefore survives a reload, is sent with
every client closed, and shows on every client that views the agent. Files upload to the host before
the message is queued, so any device can open a row's attachments.

Rows take these commands:

- **Send now** promotes the row as `interrupt` when your send behavior setting is `interrupt`, and
  as `steer` otherwise (including `queue`, where the row is already waiting and Send now should not
  cancel the turn).
- **Edit** is offered on your own messages only. It withdraws the row, then replaces the composer
  draft with its text and attachments. If the host
  already started sending the row, the draft stays as it is.
- **Cancel** withdraws the row.

A message you send directly (`steer` or `interrupt`) runs right away without taking the queued
rows; they stay in the track and go after that turn ends (unless Stop held them).

A queued message can carry a provider switch (`providerSwitch`, sent by other clients or the
SDK); its row names the target and the host switches with `switchAgentProvider` when the message's
turn comes, so the "Switched to …" row and the carried context are the same as a switch from the
model menu (spec 40 §3). JAgentDesk's model menu still switches at once; it does not stage a switch
with the next message.

A row the host is `dispatching` takes no command. A held queue shows a paused notice. The notice
does not name Stop, because a refused turn start holds the queue too.

A host without `server_info.features.agentMessageQueue` has no queue track. The composer offers no
Queue action there, and a `queue` send behavior sends as `steer`, so it does not cut the running
turn.

## The subagents track

The collapsible track above the composer in an agent's pane (`packages/app/src/subagents/track.tsx`) combines two kinds of children:

- **JAgentDesk subagents** are full managed agents. Their membership rule (`packages/app/src/subagents/select.ts`) is:

```
parentAgentId === thisAgent.id  AND  !archivedAt
```

- **Provider subagents** are child executions owned by Claude, Codex, OpenCode, Pi, OMP, or a plugin provider. They are not inserted into `AgentManager` as managed agents. Providers emit a separate descriptor and timeline stream through `agent.provider_subagents.*`; the client keeps that state outside the normal agent store and merges only the presentation rows into the track.

Children on other hosts and agents this one called there sit in the same panel under per-host tabs;
see [connected-hosts.md](connected-hosts.md#in-the-app). Within a tab the order is needs
permission, failed, running, then most recent activity.

Clicking either kind opens a workspace tab. A JAgentDesk subagent tab is a normal interactive agent pane. A provider subagent tab is a read-only timeline pane with no composer, archive, detach, rewind, or fork actions. Both panes use `AgentStreamView`, so message, reasoning, tool-call, and layout rendering stay identical.

Provider timelines use the same structural timeline item format but deliberately have a separate lifecycle and transport. A provider thread/session identifier is not a JAgentDesk agent identifier, and closing its tab is always layout-only.

Provider descriptors may include one compact subtitle. The provider owns its contents and formatting; clients display and truncate it without interpreting provider-specific model, thinking, or usage fields.

### Claude provider subagents: the task protocol

Claude Code announces subagent lifecycle on the SDK stream (`task_started` / `task_updated` / `task_notification` / `task_progress`), and JAgentDesk reads those announcements rather than reconstructing them from sidechain frames. The live source and the replay source (`packages/server/src/server/agent/providers/claude/subagents/`) both translate into one observation vocabulary, so a fact is derived once for both paths. Gotchas that are not obvious from the SDK types:

- **Not every announced task belongs in the subagents track.** Workflows (`local_workflow`) share the track with Task subagents. Background shells (`local_bash`) use Background work instead, and ambient housekeeping sets `skip_transcript`. All can carry a `tool_use_id`, so that field alone cannot choose the surface.
- **A task that was never declared gets no descriptor, by any route.** Filtered tasks still emit `task_notification`s carrying a `tool_use_id`, and still emit frames carrying `parent_tool_use_id`. Attributing either produces a descriptor with no identity and a defaulted `running` status — a nameless row that never finishes. Status, presentation updates, and sidechain frames all route through the declaration table.
- **Task ids are session-scoped, not turn-scoped.** Cancelling a turn must not clear the routing table: a backgrounded child settles after the interrupt and needs its descriptor to still exist. Cancellation instead terminalizes the declared children that were running in the foreground, and a later `task_notification` is free to correct that guess. Backgrounded children are identified by `task_updated.patch.is_backgrounded`.
- **Effort is only reachable through hooks.** It appears nowhere on the message stream at any depth, and the level JAgentDesk requests is not necessarily the level that runs — a model that does not support it is silently downgraded. A hook firing inside a subagent reports the active post-downgrade level next to its `agent_id`, which is the same id `task_started` calls `task_id`.
- **Backgrounded subagents emit no frames carrying `parent_tool_use_id` at all.** Everything keyed off that field sees nothing for one; they are visible only because the task protocol announces them.
- **On replay, `<session>/subagents/` holds every descendant, not only this session's children.** `agent-<id>.meta.json` carries `spawnDepth`: `1` is a direct child, `2+` was spawned by another subagent and its `toolUseId` names a Task call made inside its parent's session, which nothing in this transcript can resolve. Replaying those adds rows the live stream never showed, each with no Task card and no recoverable outcome, so they render as running forever. One recorded session showed 10 subagents live and would have replayed 22.
- **Replay `totalTokens` is a context-size reading, not cumulative spend.** Claude Code finalizes a subagent by summing the _last_ assistant message's usage block and shipping that as `usage.total_tokens`. Summing per-entry usage instead multiplies the cached prefix by the turn count and reports a number several times larger than the live path.

Archived JAgentDesk subagents disappear from the track, by design. To remove one from the track without closing its tab, use the **archive button** on the row — it opens a confirm dialog and archives the subagent on confirm. Provider-owned rows have no individual JAgentDesk lifecycle controls.

The track header's **Archive finished** action hides finished provider-owned rows in the current app session. Their native sessions and timelines are untouched, and managed JAgentDesk subagents are not archived by this bulk action. If a hidden provider child starts running again, the app brings it back to the track.

To keep the agent alive but remove it from the parent's track, use **detach**. The daemon clears the parent label, emits the normal agent update, and every client reclassifies the agent from subagent to root/sibling from that updated snapshot.

## Why this shape

The decision was to **decouple "close tab" from "archive" only for subagents**, rather than universally:

- **Closing a tab on a root agent still archives** — preserves the existing UX users are trained on
- **Closing a tab on a subagent is layout-only** — fixes the lossy "click to read, close to dismiss view, lose the row" flow
- **Archive button on track rows** — gives subagents an explicit lifecycle gesture in their home surface
- **Detach button on track rows** — lets a subagent continue independently without killing its work
- **Cascade archive on parent** — keeps subagents from leaking when the parent is archived

We considered universal decoupling (no tab close ever archives, archive is always explicit) but rejected it: it changes a behavior root-agent users rely on.

## Limitations

### Subagent accumulation under long-lived parents

A parent that spawns many subagents will see the track grow. Managed JAgentDesk subagents can be archived individually. Finished provider-owned rows can be hidden together with **Archive finished**; this is app-local presentation state and resets when the app restarts.

### Cross-client tab dismissal

Closing a subagent's tab on one client doesn't affect other clients' layouts. This is the expected behavior of decoupled tabs and is consistent with how layouts have always worked. Archive remains the global gesture for cross-client cleanup.

## Storage

```
$JAGENTDESK_HOME/agents/{cwd-with-dashes}/{agent-id}.json
```

`{cwd-with-dashes}` is derived from the agent's filesystem `cwd`. It is not the workspace id; agent storage stays cwd-keyed while workspace identity is the opaque workspace id.

Each agent is a single JSON file. Fields relevant to this doc:

| Field                                  | Type          | Meaning                                                                            |
| -------------------------------------- | ------------- | ---------------------------------------------------------------------------------- |
| `id`                                   | `string`      | Stable identifier                                                                  |
| `archivedAt`                           | `string?`     | Soft-delete timestamp (ISO 8601)                                                   |
| `labels["jagentdesk.parent-agent-id"]` | `string?`     | Parent agent ID, set automatically for agent-scoped creation and removed by detach |
| `lastStatus`                           | `AgentStatus` | `initializing` / `idle` / `running` / `error` / `closed`                           |

See [`docs/data-model.md`](./data-model.md) for the full agent record.
