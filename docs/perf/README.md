# Desktop performance bench

The bench of spec 47.3 (ADR-0083): it launches a packaged desktop app, JAgentDesk or Paseo, with its own userData and an isolated daemon, seeds the standard dataset, runs the scenario and writes JSON plus a B1–B10 Markdown table. Results per release live next to this file (`docs/perf/<version>.md`, `docs/perf/baseline-paseo.md`).

The scripts are in `scripts/perf/`:

| File               | Role                                                                                                                          |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| `build-desktop.sh` | Unsigned `--dir` build of a checkout: production renderer bundle, real `app.asar`, same process tree as a release             |
| `bench.mjs`        | Launch, seed, scenario, sampling, output                                                                                      |
| `dataset.mjs`      | 5 git workspaces, 200 agents, one agent with 8,000+ timeline rows, created through the product's CLI with the `mock` provider |
| `sampler.mjs`      | Per-process memory and CPU from `ps` and `top`                                                                                |
| `profile.mjs`      | Heap snapshot with retained sizes, allocation sampling, idle trace, running animations                                        |
| `report.mjs`       | Markdown for one run, or `--compare` against a Paseo run with the 47.2 budget verdicts                                        |
| `open-cycle.mjs`   | B11/B13 open cycle: ten 20,000-row agents opened in turn, in headless Chromium against the production web export (below)      |
| `daemon-load.mts`  | Daemon-only load: long agents, slow RPCs, event-loop blocks, heap (see [Daemon load bench](#daemon-load-bench))               |

## Run it

```bash
# 1. Build (heavy; run alone). Prints the .app path.
nice -n 10 scripts/perf/build-desktop.sh jagentdesk "$PWD"

# 2. Iterate with the ~5 min quick scenario
node scripts/perf/bench.mjs --product jagentdesk \
  --app "$PWD/packages/desktop/release/mac-arm64/JAgentDesk.app" --quick --out /abs/results

# 3. Full scenario (~40 min with the 30 min loop) for numbers you publish
node scripts/perf/bench.mjs --product jagentdesk --app … --label v0.12.10 --out /abs/results

# 4. Budget check against a Paseo run of the same machine
node scripts/perf/report.mjs --compare /abs/results/jagentdesk-v0.12.10.json /abs/results/paseo-v0.18.2.json
```

`SKIP_SERVER=1` skips the server rebuild when only app code changed. `--profile` adds the profiling pass (see below). `--stream-profile` records a renderer CPU profile over the stream phase and a 10 s trace inside it (see Profiling). For B6 iteration, `--stop-after stream` ends the scenario after the stream phase and `--idle-seconds N` shortens the idle phase; their B6 is comparable to a full run's, the rest of the table is not. `--keep` keeps the run directory (daemon home, userData, daemon log) for debugging; it is removed otherwise. `--loop-minutes N` overrides the loop length. `--extra-launches N` quits and reopens the app N more times after the measured launch (5 s apart, same daemon) and records each launch and their median (`timings.startupRepeats`, `timings.startupMedianMs`); the scenario then runs on the last launch.

For Paseo, build a throwaway clone at the release tag (`git clone --shared --no-checkout <paseo clone> <dir> && git -C <dir> checkout v0.18.2`, then `npm ci`) and run the same two commands with `--product paseo`.

## What it does

1. Writes the daemon `config.json` before the first start: every real provider off, usage sources off, relay off. Tailscale, dictation, voice and local-speech downloads are off by env. `XDG_STATE_HOME` and `OPENCODE_CONFIG_DIR` point into the run directory. Ports come from the OS and never hit 6767, 6768, 6790, 3000 or 5174.
2. Seed launch: the app starts its own daemon; the generator fills it through the bundled CLI, then the app is killed. The daemon keeps running, as it does when a user quits and reopens the app.
3. Measured launch, then: idle 2 min → open the long agent → stream one turn → 10 workspace switches → window hidden 60 s → one agent streams in another workspace for 40 s with the window visible (B3b, the state users sit in most of the day; no budget yet) → 30 min loop of workspace switches and agent opens. `--quick` shortens idle to 1 min, hidden to 30 s and the loop to 1 min.

The bench needs a hook in the app's main process, for the window and for the daemon flag below. Packaged Electron ignores `NODE_OPTIONS=--require` and loads only `app.asar`, so for the run the bench rewrites the root `package.json` `"main"` inside `app.asar` in place, with the same byte length, to a shim in `Contents/Resources/pb/`. The shim loads `scripts/perf/electron-guard.cjs`, then the real `dist/main.js`. The archive is restored when the run ends, and a leftover patch from a crashed run is undone on the next start. This works only on the unsigned bench builds (asar integrity validation is off); never point the bench at an installed app.

The guard:

- keeps the window off the user's screen. macOS pulls a window placed off screen back into view, so `show()` becomes `showInactive()` of a 1440×900 window with opacity 0 that ignores the mouse, and focus calls are no-ops. The app runs as an accessory app (no Dock icon, never active). With `--disable-backgrounding-occluded-windows`, Chromium still renders it as visible (`document.visibilityState === "visible"`, full frame rate). The JSON records the window state at start and end (`windowsAtStart`, `windowsAtEnd`).
- starts the app's own daemon with `<PREFIX>_NODE_ENV=development`. Packaged apps force `production` (`packages/desktop/src/daemon/node-entrypoint-launcher.ts`), and the development `mock` provider is listed only in development; nothing else reads the flag.
- serves `/webcontents`, `/windows`, `/hide` and `/show` on a loopback port for the bench.

`--probe` launches the app with the guard, prints the window state, frame rate and visibility, and quits. Use it after changing the guard. `--probe --hold N` keeps that app running N more seconds and prints the main process pid and the guard's control URL, for `vmmap -summary <pid>` or a main-process heap snapshot (`GET /inspector`, then `profileMainProcess` in `profile.mjs`).

## Metrics

- **Memory** is the physical footprint, the number Activity Monitor shows (`top`'s MEM column). RSS is reported next to it; Electron helpers share framework pages, so summed RSS over-counts.
- **CPU %** is cumulative CPU time between two samples divided by wall time; 100 % is one core. `ps`'s own `%cpu` is a decaying average and is not used.
- Process roles: `main`, `renderer-main` (the app window), `renderer-webview` (agent browser tabs), `renderer-other`, `gpu`, `network`, `storage`, `utility:*`, `supervisor`, `daemon`, `daemon-child:*` (terminal worker, go-ios, tsnet bridge, esbuild). The daemon is found as the process listening on the daemon port; the supervisor is its parent.
- **B5** is the time from the route change to the long agent's last user message (`FIXTURE-LONG-HISTORY-END`) being visible. **B7** is the time from process spawn to the first fixture workspace being visible in the sidebar, with the daemon already running. `timings.startupBreakdown` splits it, in ms from spawn: renderer navigation start (Electron main), DOM ready (bundle loaded and evaluated), first contentful paint. A single B7 moves by hundreds of ms with the machine's load, and the navigation start moves with it although no app code runs before it, so compare builds by launches interleaved in the same session (`--extra-launches`), not by B7 of runs hours apart. First paint to usable is bimodal (about 150 or 500 ms): the sidebar either renders from the renderer's persisted state or waits for the daemon's `fetch_workspaces_response` and the agents payload ([v0.12.11-perf6.md](v0.12.11-perf6.md)). `BENCH_WS_TRACE=1` logs each launch's WebSocket frames with their time from spawn.
- **B9** needs an agent browser tab; the scenario opens none yet, so it reports n/a.

## Gotchas

- The desktop app treats any unknown argv as CLI passthrough (`packages/desktop/src/daemon/cli/passthrough.ts`), so Playwright's `_electron.launch` (`--inspect=0`) turns the app into a CLI. The bench spawns the binary with no arguments and passes Chromium flags through `<PREFIX>_ELECTRON_FLAGS`, then attaches with `chromium.connectOverCDP`.
- The display in the reference machine runs at 120 Hz, so a `requestAnimationFrame` loop runs 120 times a second there.
- The mock provider keeps its own history in memory. From v0.12.11 the daemon stores every timeline in its database, so a restarted JAgentDesk daemon keeps the dataset; Paseo before 0.19 and JAgentDesk v0.12.10 lose it, which is why the dataset is seeded into the daemon the measured app uses instead of written to disk.
- `emit N tool agent stream updates` in a mock prompt creates N tool-call rows at once (max 5,000 per turn), in both products; the long agent uses four 2,000-row turns.
- `npm run build:server:clean` does not build `@jagentdesk/plugin`, so the server build fails from a clean tree. `build-desktop.sh` uses `npm run build:server`.
- The machine's load changes the numbers. Record `uptime` (the JSON carries load at start and end) and repeat key runs when the machine is quiet.
- While Playwright is attached over CDP, `win.hide()` leaves `document.visibilityState` at `"visible"`, so the app never runs its hidden-window path. The hidden phase detaches Playwright, reads CPU from `ps` only, records the page's visibility through the guard's `/visibility` (`phases.hidden.visibility` must be `["hidden"]`), and reattaches after `/show`. Runs before this change (v0.12.10 and older, Paseo 0.18.2 baseline) measured B4 with a page that thought it was visible. A raw CDP session (Profiler only) does not have this effect.
- `--profile` forces garbage collection and runs the sampling profiler, so numbers after the idle phase of a profiled run are not budget numbers.

## Profiling

`--profile` writes `<product>-<stamp>-idle.heapsnapshot` and `…-end.heapsnapshot` next to the results (open them in Chrome DevTools) and adds to the JSON:

- `profile.idle` / `profile.end`: largest objects by retained size with their dominator path, self size per constructor, detached DOM size; a 10 s trace summarised as events per second per process/thread and JS callbacks by trigger (`FireAnimationFrame`, `timer N ms`, events); `document.getAnimations()` at that moment.
- `profile.allocations`: live sampled allocations from the end of the hidden phase to the end of the scenario, by source location and by module; `profile.allocationsBeforeHidden` covers the end of idle to the hidden phase (the CDP session ends when the bench detaches, see Gotchas).

`--stream-profile` writes `<product>-<label>-stream.cpuprofile` and adds `streamProfile` to the JSON: self time per function and per module and inclusive time per function (`cpu`), and the trace summary with every renderer main-thread event (`trace.rendererMain`). It perturbs B6, so take B6 from plain runs. Forced layout shows up as self time of the JavaScript that read the geometry (a `scrollHeight` read, for example), not as a separate entry.

Bundle positions map to source files when the renderer was exported with `--source-maps` (`build-desktop.sh` does this for JAgentDesk). `node scripts/perf/profile.mjs <file.heapsnapshot>` re-runs the snapshot analysis.

## Open cycle (B11, B13)

`open-cycle.mjs` measures opening long agents in the renderer. It serves a production web export (`npx expo export --platform web --output-dir <dir> --source-maps` in `packages/app`) to headless Chromium and starts an isolated daemon from this checkout's `packages/server/dist`, with the same isolation config as the bench. No window is created, so nothing reaches the user's screen. The desktop renderer runs the same bundle; only the `.electron.*` modules differ, and none of them sit on the chat path.

```bash
node scripts/perf/open-cycle.mjs --web /abs/web-export --data /abs/dataset --out /abs/result.json \
  --cycles 2 --profile --live-rows 2000 [--snapshot /abs/end.heapsnapshot] [--label name]
```

- The first run seeds `--data`: ten agents of 20,000 rows (`--agents`, `--rows`) and 40 short ones, through the CLI and the mock provider's `emit N mixed agent stream updates` (markdown with code and tables, shell output, file reads, edits, subagents). A turn holds at most 5,000 rows, so each long agent has four of them, then a marker turn. Seeding takes about 3 minutes and 500 MB on disk. Later runs restart a daemon on the same home; the live phase adds rows, so measure on an APFS clone (`cp -cR`) of a pristine seed.
- Scenario: open each long agent until its last user message is visible, go back, repeat `--cycles` times, open the first one again (B13), then, with `--live-rows N`, stream N more rows into each agent while it is open and run one more open cycle.
- Per open: time to content, long tasks (> 50 ms) from a `PerformanceObserver`, React commits from a devtools-hook stub, the last message's movement over the next 1.5 s and frames where it vanished. `--profile` adds a CPU profile of each open in the first cycle with every busy stretch over 50 ms broken down into app frames and self time through the export's source maps; `--profile-all` profiles every open. After each cycle: JS heap after forced GC and the footprint and RSS of the page's renderer process.
- The tail page of a chat carries its whole last turn (`wholeTurns`), so in this dataset every first open fetches and hydrates about 5,000 rows (13 MB of JSON). Real turns vary; the user's agents on 2026-12-25 had 10,000–21,000 rows.
- `--nav click` (default) opens an agent by clicking its sidebar row and goes back by clicking a short agent. `--nav route` pushes the agent route and fires `popstate` instead; Expo Router answers `popstate` by remounting the root layout, so every open also re-runs app startup work (the notification router asks for permission again, for one). Browser back and forward pay that; the desktop app has no history UI.
- Last, the run wheel-scrolls the last long chat up, opens another chat, comes back and records the distance from the bottom before and after (`scrollReturn`); `--scroll-only` runs only that. Scroll with the wheel: the chat keeps following output after a programmatic `scrollTop` change.
- `--unmount-checks` repeats that check with the chat unmounted in between: opening the nine other long agents pushes it out of the pane's eight mounted tabs (`scrollAfterUnmount`). It then types unsent text into the first long agent's composer, pastes an image and queues a message behind a held tool call, unmounts the chat the same way and reads all three back (`composerAfterUnmount`).
- `--stream-open N` replaces the cycles: it first-opens N long agents while each streams 3,000 mixed rows (sent with `--no-wait` a second before the click), then N more with the CPU throttled 4x, and records time to the first streamed step on screen (`streamingOpens`).
- `--requests` counts the WebSocket requests the page sends during each open, by message type. `--ws-log` adds every WebSocket frame over 2 KB to each open, `--seed-only` stops after seeding.

## Daemon load bench

`scripts/perf/daemon-load.mts` measures B12 and B14 on the daemon alone, without the desktop app. It starts an in-process daemon with the fake providers in temp dirs on a free port, seeds 3 agents of 20,000 projected rows each through the daemon's timeline store, and prints one line per RPC an app sends when it opens a long agent: wall time, the longest event-loop block, the longest GC pause, and how long a ping sent alongside waited. Then the poll phase: each round every agent writes a row and the ledger is read, as an old app does every 5 s; it reports total time, the longest block and the peak heap without forced GC. Heap after forced GC is printed at start, after seeding and after the requests.

```bash
TSX_TSCONFIG_PATH=packages/server/tsconfig.server.json \
  node --expose-gc --import tsx scripts/perf/daemon-load.mts --agents 3 --rows 20000 --poll-rounds 5 --json /abs/out.json
```

Unset `CLAUDE*`, `PASEO*` and `JAGENTDESK*` and set `JAGENTDESK_TAILSCALE_ENABLED=0 JAGENTDESK_RELAY_ENABLED=0` first. To get the "before" numbers of a change, check out the old `packages/server/src` and run the same script. Do not use `monitorEventLoopDelay` for blocks here: its histogram reported 0–31 ms during 1.4 s blocks. The script uses a 2 ms timer's gap instead.
