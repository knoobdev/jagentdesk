# Agent progress board

The Progress pill and panel show where an agent's multi-part work stands without the user asking. The source of truth is ADR-0073 and spec 04 §27g in the spec repo. Code: `packages/server/src/server/agent/progress/`, `packages/protocol/src/agent-progress.ts`, `packages/app/src/progress/`.

Nothing here calls a model or starts a turn.

## Two parts

- **The board the agent writes.** `report_progress` replaces the whole board; the replaced one moves into the history (20 kept). It lives in `<agentId>.progress.json` next to the agent record, so `AgentStorage` must keep skipping that suffix when it loads records. The system prompt asks for it next to the ledger instruction (`progress/instructions.ts`).
- **What the daemon infers.** The ledger's goal, open items and next step; coder CLIs the agent started from its shell; what a waiting background task waits for. Inference reads only the agent's own commands (its shell tool calls and background work), as ADR-0064 does.

## Coders

`coder-detect.ts` reads a command for `claude -p`, `codex exec`, `opencode run`, `gemini -p` and the other CLIs in `CODER_CLIS`. Unlike the ADR-0064 redirect parser it accepts `"$(cat brief.md)"`, because that is how coders get their prompt; a `$(…)` stays one opaque word and only literal paths resolve.

- `cd x && claude … &` backgrounds the whole list in a subshell, so the `cd` does not carry to the next line. The detector follows that.
- A coder is running while a process other than a reader (`tail -f`) holds its log open. The log is found with `lsof` on that one file (on Linux, the daemon user's own `/proc/*/fd`), because coders started with `&` are reparented away from the agent's process tree.
- The exit code is known only when the coder was started as provider background work; otherwise it shows "Exited".
- Commits are `git log --since=<start>` in the coder's folder, so two coders in one folder share them.
- Only the last log line leaves the daemon, masked and cut to 200 characters. The log must pass ADR-0064's rules (agent folder or system temp, regular file, no symlink, no secret pattern).

Labels come from the background item's description, then the prompt file's name, then the prompt's first line.

## Waits

`wait-explain.ts` reads the first `while`/`until` loop of the command, or of the script it runs: `[ -f x ]`, `kill -0 pid`, `grep -q text file`, `while true … if …; then break`, else the condition text. "Checks so far" is one plus the full intervals since the task started, so it is exact only for loops whose check is instant.

## Where it shows

- The pill (`app/src/progress/track.tsx`) sits in the agent chat's tracker rail (`panels/agent-tracks.tsx`). Wide screens open the inspector's Progress tab (a core explorer tab like Ledger); phones open a sheet.
- A running background task whose command or script is a `sleep` loop gets a Progress tab in its detail, selected first.
- TODO(bot chats): spec 04 §27g also wants the pill on bot chats. Bot chats have no tracker rail on main yet; when they get one, mount `ProgressTrack` there with the bot's agent id.

## Cadence

- The board and the ledger push at once: `report_progress` and `update_session_ledger` dispatch `agent_progress`, which re-sends the agent payload (`progress` summary for the pill) and refreshes open subscriptions.
- Coder state is sampled every 15 s only while an `agent.progress.subscribe` is open (as ADR-0066). The app subscribes from the panel, the sheet and the task's Progress tab, never from the pill.
- A wait's count moves at its next check: the service schedules a push for the earliest `nextCheckAt`.

## The reminder

`takeNudge` returns one line when a background task ended since the last report, or when the board is older than 10 minutes while work runs (then at most every 10 minutes). It is taken once and rides on something the agent receives anyway:

- any JAgentDesk tool result (`createJAgentDeskToolCatalog` → `executeTool`, so MCP and native tool paths both get it);
- Claude's `PostToolUse` hook (`additionalContext`) for any other tool;
- the finish notice a parent gets when a child agent finishes.

Provider-owned background notifications (Claude's `task_notification`) cannot be edited; the next tool result carries the line instead.
