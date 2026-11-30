# Agent progress board

The Progress pill and panel show where an agent's multi-part work stands without the user asking. The source of truth is ADR-0073 and spec 04 §27g in the spec repo. Code: `packages/server/src/server/agent/progress/`, `packages/protocol/src/agent-progress.ts`, `packages/app/src/progress/`; detached processes in `server/agent/detached/`, `protocol/src/agent-detached.ts`, `app/src/detached/`.

Nothing here calls a model or starts a turn.

## Two parts

- **The board the agent writes.** `report_progress` replaces the whole board; the replaced one moves into the history (20 kept). It lives in `<agentId>.progress.json` next to the agent record, so `AgentStorage` must keep skipping that suffix when it loads records. The system prompt asks for it next to the ledger instruction (`progress/instructions.ts`).
- **What the daemon infers.** The ledger's goal, open items and next step; coder CLIs the agent started from its shell or left running detached; what a waiting background task waits for. Inference reads only the agent's own commands (its shell tool calls and background work), as ADR-0064 does.

## Coders

`coder-detect.ts` reads a command for `claude -p`, `codex exec`, `opencode run`, `gemini -p` and the other CLIs in `CODER_CLIS`. Unlike the ADR-0064 redirect parser it accepts `"$(cat brief.md)"`, because that is how coders get their prompt; a `$(…)` stays one opaque word and only literal paths resolve.

- `cd x && claude … &` backgrounds the whole list in a subshell, so the `cd` does not carry to the next line. The detector follows that.
- A coder is running while a process other than a reader (`tail -f`) holds its log open. The log is found with `lsof` on that one file (on Linux, the daemon user's own `/proc/*/fd`), because coders started with `&` are reparented away from the agent's process tree.
- The exit code is known only when the coder was started as provider background work; otherwise it shows "Exited".
- Commits are `git log --since=<start>` in the coder's folder, so two coders in one folder share them.
- Only the last log line leaves the daemon, masked and cut to 200 characters. The log must pass ADR-0064's rules (agent folder or system temp, regular file, no symlink, no secret pattern).

Labels come from the background item's description, then the prompt file's name, then the prompt's first line.

## Detached processes

`nohup zsh launch.sh > /dev/null 2>&1 & disown` returns at once, so no provider counts it as background work, and the launcher is reparented to PID 1. Every process under it still carries the agent's `JAGENTDESK_AGENT_ID`, and that is how the daemon finds it (ADR-0073 §6–8).

- Read that one variable and nothing else. macOS: `agent-env-reader.ts` runs a perl script (perl ships with macOS; Node has no sysctl) that calls `sysctl(KERN_PROCARGS2)` per pid and prints only `pid<TAB>value`. Do not switch to `ps -E`: it hands the daemon every variable of every process. Linux: `/proc/<pid>/environ`. Windows: "Not available on Windows". The privacy test in `agent-env-reader.test.ts` must keep passing.
- macOS withholds the environment of Apple's platform binaries (`/bin/zsh`, `/bin/sh`, `/bin/sleep`) from everyone. Only processes like `node`, `claude` or `codex` show the id, so `detached-groups.ts` starts from those and climbs through parents that show the id or withheld their environment, up to the launcher, then takes the launcher's subtree. A detached script that runs only platform binaries (a bare `sleep` loop) is invisible on macOS.
- The daemon's own tree, every agent's provider processes and every background-work pid are attached, never detached.
- The log comes from the coder's redirect in the launcher's script, then from the agent's shell call that names the script, then from the launcher's own command line, under ADR-0064's file rules. `cd "$(dirname "$0")"` is written out as the script's folder first, or relative redirects do not resolve.
- An agent counts while it is live or stored and not archived: detached work outlives a daemon restart. Its folder for the file rules comes from the stored record then.
- Stop re-scans, signals every member with SIGTERM, and signals `-pgid` only when every process of that group is a member and it is not the daemon's own group. A mock-provider shell shares the daemon's process group.
- The pill count rides on the progress summary (`detached`), not on its own payload field: one more field on the agent payload pushed the outbound union past TS7056.

## Waits

`wait-explain.ts` reads the first `while`/`until` loop of the command, or of the script it runs: `[ -f x ]`, `kill -0 pid`, `grep -q text file`, `while true … if …; then break`, else the condition text. "Checks so far" is one plus the full intervals since the task started, so it is exact only for loops whose check is instant.

## Where it shows

- The pill (`app/src/progress/track.tsx`) sits in the agent chat's tracker rail (`panels/agent-tracks.tsx`). Wide screens open the inspector's Progress tab (a core explorer tab like Ledger); phones open a sheet.
- The `{{n}} detached` pill (`app/src/detached/track.tsx`) sits next to it: a popover on wide screens, a sheet on phones, with Stop per group and Stop all, each behind a confirmation.
- Stopping an agent (its Stop button) or archiving it from the app asks "Also stop {{n}} detached processes this agent started?", Stop them by default (ADR-0075 §3). Settings → host → Agents "Stop an agent's detached processes when it stops" (`stopDetachedOnStop`, on by default) turns the question off; the processes then keep running. Detached coders left running after the user told agents to stop are how the app once started by itself.
- A running background task whose command or script is a `sleep` loop gets a Progress tab in its detail, selected first.
- TODO(bot chats): spec 04 §27g also wants the pill on bot chats. Bot chats have no tracker rail on main yet; when they get one, mount `ProgressTrack` there with the bot's agent id.

## Cadence

- The board and the ledger push at once: `report_progress` and `update_session_ledger` dispatch `agent_progress`, which re-sends the agent payload (`progress` summary for the pill) and refreshes open subscriptions.
- Coder state is sampled every 15 s only while an `agent.progress.subscribe` is open (as ADR-0066). The app subscribes from the panel, the sheet and the task's Progress tab, never from the pill.
- Detached processes are recounted every 60 s for the `{{n}} detached` pill, and sampled every 15 s only while someone watches: an open `agent.detached.subscribe` (the pill's popover or sheet) or a Progress subscription.
- A wait's count moves at its next check: the service schedules a push for the earliest `nextCheckAt`.

## The reminder

`takeNudge` returns one line when a background task ended since the last report, or when the board is older than 10 minutes while work runs (then at most every 10 minutes). It is taken once and rides on something the agent receives anyway:

- any JAgentDesk tool result (`createJAgentDeskToolCatalog` → `executeTool`, so MCP and native tool paths both get it);
- Claude's `PostToolUse` hook (`additionalContext`) for any other tool;
- the finish notice a parent gets when a child agent finishes.

Provider-owned background notifications (Claude's `task_notification`) cannot be edited; the next tool result carries the line instead.
