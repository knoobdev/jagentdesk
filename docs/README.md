# JAgentDesk docs

Docs for people working on JAgentDesk. User-facing guides live in [`public-docs/`](../public-docs/index.md);
release notes live in [`releases/`](releases/v0.16.1.md).

## Product

- [product.md](product.md) — what JAgentDesk is, who it is for, what ships in v0.16.1.
- [glossary.md](glossary.md) — the terms to use; the UI label wins.
- [paseo-port/0.19.0.md](paseo-port/0.19.0.md) — Paseo 0.19.0 port ledger (ADR-0087).
- [paseo-port/0.19.1.md](paseo-port/0.19.1.md) — Paseo 0.19.1 port ledger (ADR-0087).
- [paseo-port/0.19.3.md](paseo-port/0.19.3.md) — Paseo 0.19.2 and 0.19.3 port ledger (ADR-0087).
- [paseo-port/0.20.0.md](paseo-port/0.20.0.md) — Paseo 0.20.0 port ledger (ADR-0092).
- [paseo-port/0.20.1-0.20.2-and-main.md](paseo-port/0.20.1-0.20.2-and-main.md) — Paseo 0.20.1/0.20.2 + main port ledger (ADR-0092).
- [paseo-port/0.20.3-and-main.md](paseo-port/0.20.3-and-main.md) — Paseo 0.20.3 + main port ledger (ADR-0092).
- [paseo-port/0.22.1.md](paseo-port/0.22.1.md) — Paseo 0.22.1 port ledger, in progress (ADR-0092).
- [releases/v0.16.1.md](releases/v0.16.1.md) — release notes for v0.16.1.
- [releases/v0.14.1.md](releases/v0.14.1.md) — release notes for v0.14.1.
- [releases/v0.13.0-beta.3.md](releases/v0.13.0-beta.3.md) — release notes for v0.13.0-beta.3.
- [releases/v0.13.0-beta.1.md](releases/v0.13.0-beta.1.md) — release notes for v0.13.0-beta.1.
- [releases/v0.12.5.md](releases/v0.12.5.md) — release notes for v0.12.5.
- [releases/v0.12.4.md](releases/v0.12.4.md) — release notes for v0.12.4.
- [releases/v0.12.3.md](releases/v0.12.3.md) — release notes for v0.12.3.
- [releases/v0.12.2.md](releases/v0.12.2.md) — release notes for v0.12.2.
- [releases/v0.12.1.md](releases/v0.12.1.md) — release notes for v0.12.1.
- [releases/v0.12.0.md](releases/v0.12.0.md) — release notes for v0.12.0.
- [releases/v0.11.1.md](releases/v0.11.1.md) — release notes for v0.11.1.
- [releases/v0.11.0.md](releases/v0.11.0.md) — release notes for v0.11.0.
- [releases/v0.10.1.md](releases/v0.10.1.md) — release notes for v0.10.1.
- [releases/v0.10.0.md](releases/v0.10.0.md) — release notes for v0.10.0.

## Architecture

- [architecture.md](architecture.md) — packages, daemon, clients, WebSocket API and data flow.
- [data-model.md](data-model.md) — files under `$JAGENTDESK_HOME`, schemas, atomic writes, config keys.
- [agent-lifecycle.md](agent-lifecycle.md) — agent states, parents and children, archive, idle release, background work and its detail and live output.
- [orchestration.md](orchestration.md) — Supervisor → Lead → Peer (ORC).
- [cross-provider-continuity.md](cross-provider-continuity.md) — session ledger, provider switches, usage-limit failover, children on other providers.
- [agent-progress.md](agent-progress.md) — progress board: `report_progress`, inferred coders and waits, detached processes, sampling cadence, the update reminder.
- [durable-context.md](durable-context.md) — compaction signals, re-grounding after compaction, recitation, ledger nudge, rollover, capture lessons.
- [bots.md](bots.md) — Bots laid out like Orca's (sidebar section, bot page with Home Chat and its Home · Connectors · Chats · Files panel): storage, work flow, permissions, triggers, GitHub/GitLab/Telegram/Slack connectors, sharing by link.
- [timeline-sync.md](timeline-sync.md) — how chat reaches clients and the replica cache.
- [terminal-worker.md](terminal-worker.md) — the persistent terminal worker.
- [terminal-performance.md](terminal-performance.md) — terminal latency, coalescing and backpressure.
- [perf/README.md](perf/README.md) — desktop performance bench (B1–B10 against Paseo) and per-release results.
- [terminal-activity.md](terminal-activity.md) — terminal activity indicators and hook providers.
- [agent-stream-performance.md](agent-stream-performance.md) — assistant text coalescing and paced reveal.
- [markdown-renderer.md](markdown-renderer.md) — the vendored Markdown engine fork, its layout and backports.
- [notifications.md](notifications.md) — OS notifications, startup readiness, deferred targets, the bell list.

## Protocol and security

- [rpc-namespacing.md](rpc-namespacing.md) — naming for WebSocket RPCs.
- [protocol-compatibility.md](protocol-compatibility.md) — app/daemon version drift, feature gates, COMPAT tags.
- [protocol-validation.md](protocol-validation.md) — generated inbound validation and schema rules.
- [permissions.md](permissions.md) — daemon permissions, principals, pairing (SAS) and admission.
- [relay.md](relay.md) — the encrypted relay next to Tailscale.
- [connected-hosts.md](connected-hosts.md) — daemon-to-daemon pairing and routed agents.
- [service-proxy.md](service-proxy.md) — exposing workspace services at public URLs.
- [../SECURITY.md](../SECURITY.md) — threat model.

## Features

- [builtin-plugins.md](builtin-plugins.md) — the 18 built-in features in `plugins/<id>/`, switches and host APIs.
- [plugins.md](plugins.md) — local and bundled plugins: manifest, sources, RPCs, surfaces.
- [providers.md](providers.md) — adding an agent provider end to end.
- [custom-providers.md](custom-providers.md) — custom provider config, API providers, profiles, ACP agents.
- [forge-providers.md](forge-providers.md) — adding a git forge.
- [skills.md](skills.md) — the skills hub.
- [memory.md](memory.md) — the Memory built-in: storage, auto-inject and its threshold, tools, chip.
- [docker.md](docker.md) — running the daemon and web UI in Docker.
- [kubernetes.md](kubernetes.md) — the Clusters built-in.
- [signoz.md](signoz.md) — the SigNoz built-in and its cockpit RPC contract.
- [databases.md](databases.md) — the Databases built-in.
- [ssh.md](ssh.md) — the SSH servers built-in.
- [remote-tasks.md](remote-tasks.md) — the Remote tasks built-in.
- [remote-approvals.md](remote-approvals.md) — approve once, in this chat, or always for tools on a remote machine.
- [remote-devices.md](remote-devices.md) — the Remote devices built-in: devices, lease, consent, `device_*` tools, RPCs.
- [remote-devices-protocol.md](remote-devices-protocol.md) — wire protocol between a device agent and the daemon.
- [device-agent.md](device-agent.md) — the desktop device agent in Go: layout, platform gotchas, Xvfb test, signing and updates.
- [device-agent-android.md](device-agent-android.md) — the Android device agent APK: why not on Play, command mapping, owner side, tests, releases.
- [simulators.md](simulators.md) — the Devices & simulators built-in.
- [host-tools.md](host-tools.md) — host capabilities and the tool installer.
- [agentic-browser.md](agentic-browser.md) — the Agentic browser built-in.

## App UI

- [design.md](design.md) — design system: tokens, buttons, hierarchy, density, states.
- [themes.md](themes.md) — Gumloop and classic shells, sidebar and drawer.
- [unistyles.md](unistyles.md) — Unistyles rules and gotchas.
- [hover.md](hover.md) — the hover pattern.
- [menus.md](menus.md) — the menu engine.
- [drag-reorder.md](drag-reorder.md) — reorderable lists, the scroll view that hosts the drag, grips.
- [floating-panels.md](floating-panels.md) — anchored popovers.
- [forms.md](forms.md) — form architecture.
- [mobile-panels.md](mobile-panels.md) — compact panels, gestures and sheets.
- [expo-router.md](expo-router.md) — routes, startup restore, blank-screen gotchas.
- [file-icons.md](file-icons.md) — file explorer icons.
- [i18n.md](i18n.md) — translations.
- [coding-standards.md](coding-standards.md) — types, errors, state, React patterns.

## Development and testing

- [development.md](development.md) — dev servers, build order, CLI, debugging.
- [testing.md](testing.md) — how to write and run tests.
- [qa.md](qa.md) — the evidence bar for pull requests.
- [mobile-testing.md](mobile-testing.md) — Maestro and mobile test workflows.
- [ad-hoc-daemon-testing.md](ad-hoc-daemon-testing.md) — an isolated in-process daemon for tests.
- [browser-capture-harness.md](browser-capture-harness.md) — the Electron browser screenshot harness.
- [android.md](android.md) — app variants, builds, version codes, F-Droid.
- [install-ios.md](install-ios.md) — install the iOS IPA with Sideloadly.
- [building-releases.md](building-releases.md) — cut a release.
