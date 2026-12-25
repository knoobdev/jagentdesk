# Connected hosts

A saved host belongs to the daemon that stores it. The app's saved connections remain separate. Use
`registrationId` to manage the saved entry and the destination's pinned `serverId` to route work.
Below, A is the daemon that saves the host and B is the destination.

## Pairing and recovery

In the app, open B's host settings, choose **Pair a device**, and copy the pairing link. On A, run
`jagentdesk host add '<pairing-link>' --label build`. Compare the six-digit verification code and
confirm on B and with `y` in the CLI. Neither side can complete pairing alone. The exchange expires
after two minutes; an incomplete exchange saves no registration. This is the same SAS exchange as
[device pairing](permissions.md#device-pairing); A identifies itself as a `daemon` device.

An attempt opened with `pairing.sas.begin { purpose: "host-link" }` admits only `kind: "daemon"`.
Any other `pair_hello` gets `pair_error` `pairing_bad_key`, and the attempt stays open for the
daemon it was opened for. The app uses this for one-tap linking when it is directly connected to both
daemons. Other `purpose` values are ignored, as on a daemon that predates the field. Routed sessions
cannot open a pairing attempt.

Each registration has its own Ed25519 device key. Keys live
only in A's `hosts.json`, written atomically with fsync and mode `0600`. Startup repairs its mode.
List and inspect return safe summaries. Keep this file out of diagnostic bundles.

Connections use paired loopback, the daemon's tsnet SOCKS5 egress, or the existing encrypted relay.
There is no password or SSH connector for saved hosts. Tailnet links pin the verified node like any
other paired device. See [relay](relay.md) for the relay path.

Identity changes, duplicate destinations, self connections, and rejected device credentials stay in
`error` until an explicit update, enable, or daemon restart. Replacing a connection repeats pairing;
changing its pinned identity also requires `--replace-identity`. An older destination is `outdated`
and retries with backoff capped at 60 seconds. Disable and remove cancel pending retries.

`host ls`, `inspect`, `update`, `enable`, `disable`, and `rm` require `daemon.manage`, as does adding.
Removing a registration closes A's link and deletes its key. Agents and workspaces on B remain.
Revoking A's paired device on B closes the physical link and its routed sessions.

## Authority and ownership

One registration owns one physical link. Each API scope opens an isolated virtual session on B.
B intersects forwarded session permissions with the authenticated physical link's permissions.
A replaces the routed hello's identity and grants with the admitted caller's values. A network hello
cannot declare itself routed. Legacy sessions with narrower RPC scopes cannot delegate host authority.
A routed session cannot open another route or manage B's saved hosts. Saving B gives B no access to A.

Dispose an SDK API scope to release its sessions and observations. Sibling scopes and the saved link
remain. Losing the physical link rejects submitted requests with `DAEMON_CONNECTION_LOST`,
`outcome: "unknown"`, and the destination `serverId`. Inspect B before retrying a mutation.

The limits are 32 registrations, 64 channels per link, 4 MiB queued per channel, and 32 MiB queued per
link. Channel overflow closes that channel. Forwarding acknowledgments retain output until the final
physical write drains. Binary route headers wrap the original terminal/file bytes without base64;
the header is included in the existing 100 MiB message ceiling.

## Delegation and finish observation

`list_hosts` includes this daemon and enabled saved destinations; a disabled registration is not
listed. It sits in the `agents` tool area beside `send_agent_prompt`. Every agent on B is a valid
target, including agents created before pairing and agents without a parent label. `create_workspace`, `list_workspaces`,
`create_agent`, `send_agent_prompt`, `get_agent_status`, `get_agent_activity`, and `list_agents`
accept an optional `serverId`. Omit it for this daemon. Remote creation requires a destination
`workspaceId` and explicit `provider/model`. Caller directories never become remote defaults.
Same-provider remote children inherit the caller's mode unless an explicit mode is supplied.

Agent-originated prompts use the shared delivery queue, including remote sends. A definitely unsent
prompt creates no finish intent. An ambiguous response retains intent because B may have admitted it.
Notifications name the destination host and child. Three failed observations end a watch with an
unknown-status notice. Connecting attempts do not spend that budget. Removing the registration
reports host unavailability. Neither notice says the child finished.

Remote intent is stored in `remote-finish-subscriptions.json` until the parent accepts notification
dispatch. It is separate from the existing local intent file because that format and its startup
reconciliation predate connected hosts. Restart restores remote observations after host links are
available. Delivery failures retain the captured outcome and retry dispatch without re-observing it.

## Remote calls

A records every cross-host `create_agent` and `send_agent_prompt` an agent makes, including
`notifyOnFinish: false`, in `remote-agent-calls.json` (`0600`, no prompt text). There is one entry
per caller, host, and target, and at most 64 per caller; the oldest finished or failed entry goes
first. `hosts.calls.list` answers with the caller's list and `hosts.calls.changed` carries the whole
list on every change. A prompt's entry is written before the send. A definite rejection restores the
previous entry; an ambiguous failure keeps it and observes. Deleting the caller removes its entries;
archiving keeps them.

`finished` needs an observed turn start: a turn that ended unseen, for example while A was down,
is `idle`. B ends its agents' turns before it drops the link when it stops, and its restart resumes
them. A cancelled, closed, or errored turn therefore counts as `failed` only if B still answers five
seconds later. Otherwise the link loss path applies: three failed observations, or a removed,
disabled, or rejected registration, turn every entry without a result into `host_unavailable`. When
B is connected again, A observes those entries again. Waiting for a link that is connecting uses
host change events, not a timer.

Finish watches and remote calls share one routed session per host and one `agent_stream`
subscription on it (`agent/host-operations/shared-hosts.ts`). Do not open a session per watched
agent: the link allows 64 channels.

The app discovers routed connection candidates from A and shows qualified children in the parent's
Subagents track with their host label. Opening a child uses the destination's ordinary session and
navigation, choosing a direct connection when available or the discovered route through A.

## In the app

A's saved-host directory (`hosts.list { observe: true }`) is authoritative for the `via:<A>`
connections it hands out (`packages/app/src/runtime/host-discovery.ts`). An enabled destination gets
the route; a destination that is disabled or gone loses it, and a host left with no connection leaves
the host list. The host layout then redirects whoever was looking at it, as for any unconfigured host.
Direct connections and routes through other origins are untouched. Only a directory A delivered
counts: an offline A or a failed request removes nothing.

The track panel has one tab per host (`packages/app/src/subagents/track-tabs.ts`): "This host" first,
then every other host with an agent in the chat, by label. A host's tab holds its children and every
other agent the caller reached there with `create_agent` or `send_agent_prompt`, the latter from A's
`hosts.calls.*` list and never from the timeline. A target that is also a child gets one row. Calls
count in the pill's states like children; a `host_unavailable` call has no known outcome and earns no
mark. One host draws no tab row. Every tab's list stays mounted so each keeps its scroll, and the list
area is as tall as the tallest tab so switching never resizes the popover. Opening
either kind uses the destination's ordinary session and navigation, choosing a direct connection when
available or the discovered route through A. A `host_unavailable` row, or a host the app has no
live connection to, shows a notice instead of a cached copy, also for a call that already finished.

A child is a subagent only on the host its parent runs on: `isSubagentOnHost` in
`packages/protocol/src/agent-labels.ts` is the one rule, for the daemon (attention, notifications,
History's `excludeSubagents`) and the app (`normalizeAgentSnapshot` keeps `parentAgentId` only for a
local parent). An agent A created on B is a root agent on B everywhere, at once, and shows "From A".
Do not test `isDelegatedAgent` to hide an agent: it is true for those children too. Archive cascade
only ever walks local records, so it does not change.

`background` never hides on B what A created. Models send `background: true` on `create_agent` to
mean "don't wait", which hid every agent they made on B. A's host operations drop `background` for
remote creates, and B applies `effectiveBackground`
(`packages/server/src/server/agent/effective-background.ts`) at creation and in `AgentStorage` on
read and write, so agents an older A or B stored hidden show after B updates. An agent in a
background workspace is background too, so the workspace follows: `requestedBackground` decides
`background` once per create request on B, for the agent and the workspace made for it, and at
start `showRemoteCreatedWorkspaces` shows each hidden workspace that holds an agent from another
host, once per workspace (`projects/shown-remote-created-workspaces.json`), so one hidden again
later stays hidden. Same-host background agents and workspaces stay hidden. A hidden workspace from
an older A's `create_workspace { background: true }` with no agent in it names no creator, so it
stays hidden.

The project list never narrows itself. `focusHost` (notifications, the sidebar footer's host picker,
plugins) sets the footer's own `currentHost` and adds the target to a filter that is on; only the
display menu removes a host. While the filter hides a host, "Showing N of M hosts" sits under
Projects with "Show all". `sidebar-view` v5 cleared stored filters once, because older versions wrote
them on navigation.
