# Remote machine approvals

Tools that act on one remote machine — `remote_run`, `remote_job_stop`, `device_shell`,
`device_file_push`, the `ssh_*` and `docker_*` tools that ask — can be approved once, for the chat,
or for good, instead of on every call (ADR-0096, spec 33.7, 15.13). Rules live on the host that runs
the agent.

Code: `packages/server/src/server/agent/remote-approvals.ts` (store and keys), the gate in
`AgentManager.requestHostToolPermission`, the RPCs in `packages/server/src/server/remote-approvals-session.ts`,
the app group in `packages/app/src/screens/settings/remote-machines-section.tsx`.

## Tagging a tool

Pass `remoteTarget: { key, label }` with the permission request. Build the key with
`remoteTargetKeyForServer` from `host-api.ts`: `ssh:<serverId>` for an SSH server, `device:<device key>`
for a paired device. A rule matches the key exactly, so every tool that reaches the same machine
must produce the same key; `remote_run` on a device and `device_shell` on that device both give
`device:<key>`. A tool whose machine is unknown (a stopped job or forward the daemon no longer has)
sends no target and keeps the plain card.

Never tag:

- the device owner's consent ("Ask me each time"), Pause agent, or pairing;
- a sensitive on-screen press (Send, Pay, Delete… in `plugins/remote-devices/server/sensitive.ts`).
  `RemoteDevicesDeps.requestPermission` has no target field so this cannot happen by accident;
- requests with `alwaysAsk`. The gate ignores the target for them anyway.

## The card

With a target, the daemon replaces the request's actions with `allow_once`, `allow_chat`,
`allow_always`, `deny` and sets `metadata.remoteApproval`. Old apps render the four buttons because
cards show the actions the request declares (spec 04.21). The app hides `allow_always` from a session
without `daemon.manage`.

Rules are created only by a person answering a card. `respondToPermission` takes a `grantor`, and only
the session's `agent_permission_response` path passes one. Every other caller — the
`respond_to_permission` agent tool, bots, voice, plugins — gets `RemoteApprovalAccessDenied` for a
standing answer, and the card keeps waiting. `allow_always` also needs `daemon.manage`; the session
answers a refusal with `rpc_error` `access_denied`.

A standing answer also releases the other waiting cards the new rule covers, so parallel lanes do not
leave a card behind. It releases only cards the chat still shows. A card whose turn ends or is
interrupted, or whose chat is closed, archived or removed, is settled as denied right then, so no later
answer or rule can run a command the user already cancelled. Refreshing the provider's own pending list
keeps the daemon's host cards.

## Scope

"In this chat" is the agent whose card was answered plus every agent below it through
`PARENT_AGENT_ID_LABEL` on this host. A parent on another host is not in the lineage, so a grant on
host A means nothing on host B. Archiving or deleting the chat removes its rules; archiving a child
does not touch the parent's rule.

## Storage

`$JAGENTDESK_HOME/remote-approvals.json`, `0600`, written atomically. It holds `bypass` and the rules:
machine key and label, scope, times. Never a command, output or secret. A file that fails to parse is
read as no rules and no bypass. A change takes effect only after its write succeeds: a failed grant or
bypass is not on, and a failed remove leaves the rule listed and in force.

The last use sits on the path of every approved call, so it never waits and never fails the call. The
exact time is kept in memory for the list, saved at most once a minute per rule, and saved when the
daemon stops. Each auto-approval logs `agent`, `tool`, `targetKey` and `ruleId` at `info`, without the
command.

## Verifying

- `packages/server/src/server/agent/remote-approvals.test.ts` — store: corrupt file, restart, mode,
  failed writes, last-use throttling.
- `packages/server/src/server/remote-approvals-session.test.ts` — `remote.approvals.changed` order.
- `packages/server/src/server/agent/remote-approvals.agent-manager.test.ts` — the gate's security rules.
- `packages/server/src/server/daemon-e2e/remote-approvals.e2e.test.ts` — isolated daemon, fake provider,
  in-process SSH server: card → Allow in this chat → no card for the chat and its child → Remove → card,
  then the last use saved on shutdown.
