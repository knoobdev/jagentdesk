<h1 align="center">JAgentDesk</h1>

<p align="center">
  <a href="https://desk.jagents.workers.dev"><img alt="Website" src="https://img.shields.io/badge/Website-desk.jagents.workers.dev-69aef8?style=for-the-badge&logo=googlechrome&logoColor=white"></a>
  &nbsp;
  <a href="https://github.com/knoobdev/jagentdesk/releases/latest"><img alt="Download the latest release" src="https://img.shields.io/github/v/release/knoobdev/jagentdesk?style=for-the-badge&label=Download&color=2ea44f"></a>
  &nbsp;
  <a href="https://www.paypal.com/cgi-bin/webscr?cmd=_xclick&business=kcode54119%40gmail.com&item_name=Coffee+for+JAgentDesk&currency_code=USD&no_shipping=1"><img alt="Buy me a coffee via PayPal" src="https://img.shields.io/badge/%E2%98%95%20Buy%20me%20a%20coffee-PayPal-0070BA?style=for-the-badge&logo=paypal&logoColor=white"></a>
</p>

<p align="center"><b>Self-hosted remote control for your coding agents — your dev environment, in your pocket.</b></p>

<p align="center"><a href="https://desk.jagents.workers.dev"><b>desk.jagents.workers.dev</b></a> · <a href="https://desk.jagents.workers.dev/docs">Docs</a> · <a href="https://desk.jagents.workers.dev/download">Download</a></p>

<p align="center">
  <img src="docs/images/chat.png" alt="JAgentDesk desktop: an agent at work" width="100%">
</p>

<p align="center">
  <img src="docs/images/phone-drawer.png" alt="JAgentDesk on a phone: projects and agents" width="32%">
  &nbsp;
  <img src="docs/images/phone-chat.png" alt="JAgentDesk on a phone: chatting with an agent" width="32%">
</p>

JAgentDesk runs AI coding agents (Claude Code, Codex, GitHub Copilot, OpenCode, Pi, OMP and more) on your own machine and
lets you drive them from anywhere. A **daemon** on your workstation runs the agents; the **desktop** app (macOS, Windows,
Linux) and the **mobile** app (iOS, Android) connect to it through an **end-to-end encrypted relay** or **Tailscale**. Your
code stays on your machine, and every device pairs with the daemon first by comparing a six-digit code on both screens.

- **Agents from anywhere** — start agents, steer or queue messages, watch tool calls stream in, review diffs and approve
  actions from desktop or phone.
- **Every provider, same tools** — Claude Code, Codex, Copilot, OpenCode, Pi, OMP, ACP agents and your own OpenAI- or
  Anthropic-compatible servers; switch provider mid-conversation without losing context.
- **MCP Manager** — tell an agent "use the Mobbin MCP": it finds the official server, installs it after you approve, shows
  **Connect** for sign-in, and every provider can use it.
- **Remote devices** — install a small device agent on Windows, macOS, Linux or Android and let agents (and you) control the
  screen like remote desktop software: H.264 live view, typing, clipboard, shell and files both ways.
- **Workspaces** — projects, Git worktrees, branches and pull requests, Changes with commit and push, files, and terminals
  that survive restarts.
- **Bots** — long-lived assistants that plan work, hand it to worker agents and report back; reach them from the app,
  Slack, GitHub, GitLab or Telegram.
- **Built-in tools** — Docker, Kubernetes, databases, SSH servers, Jira, Argo CD, GitHub/GitLab/Bitbucket, iOS and Android
  devices, Sentry, SigNoz; each is a plugin you can switch off per host.
- **Memory, Skills and Usage** — memories agents recall without extra model calls, one hub for SKILL.md skills, and plan
  limits for every agent account.
- **Connected hosts** — link your laptop and your PC with one tap: agents on one find, message and start agents on the other,
  you follow them live from the calling chat, and your phone reaches both.
- **Schedules and a CLI** — scheduled runs, and `jagentdesk` from the terminal.

**What's new in v0.15.0:** link two of your machines with one tap (Settings → your host → Connected hosts) and their
agents can find, message and start each other, including agents that were already there. The calling chat shows a live
"Remote calls" list and opens the other agent's chat, the receiving chat names who is writing, and a phone paired with one
machine reaches the machines linked to it. Every
release: [CHANGELOG.md](CHANGELOG.md) · [releases](https://github.com/knoobdev/jagentdesk/releases).

## Highlights

**Bots** — a bot keeps its own chat, hands items to worker agents in their own worktrees and asks you only when it needs a
decision. [docs/bots.md](docs/bots.md)

<p align="center"><img src="docs/images/bots.png" alt="A bot's Home Chat with an item waiting for a decision" width="100%"></p>

**Built-in tools** — Docker containers grouped by Compose project, Kubernetes, a database IDE, SSH servers and more, each with
a chat agent scoped to it. [docs/builtin-plugins.md](docs/builtin-plugins.md)

<p align="center"><img src="docs/images/docker.png" alt="Docker: containers grouped by Compose project" width="100%"></p>

## ☕ Support JAgentDesk

JAgentDesk is free and open source. If it saves you time, buy me a coffee — it keeps new features and fixes coming.

<p align="center">
  <a href="https://www.paypal.com/cgi-bin/webscr?cmd=_xclick&business=kcode54119%40gmail.com&item_name=Coffee+for+JAgentDesk&currency_code=USD&no_shipping=1"><img alt="Pay with PayPal" src="https://www.paypalobjects.com/en_US/i/btn/btn_buynowCC_LG.gif" width="220"></a>
</p>

<p align="center">Or send any amount with PayPal to <b>kcode54119@gmail.com</b> (Send → “Friends and family”) — thank you! 🙏</p>

## Getting started

1. Download the app from the **[latest release](https://github.com/knoobdev/jagentdesk/releases/latest)**: macOS (Apple
   Silicon or Intel — pick the right one), Windows (x64, ARM64), Linux (AppImage, deb, rpm), Android (APK) or iOS (IPA,
   [install with Sideloadly](docs/install-ios.md)). The desktop app starts its own daemon.
2. Add your phone: on the desktop open **Pair a device**, on the phone tap **Scan QR code**, and confirm the same six digits
   on both screens. No Tailscale account is needed; **Sign in to Tailscale** is there for a direct tailnet connection.
3. Optional: **Devices → Add device** to control another computer or phone, and **Settings → Host → Plugins** to turn tools
   on or off.

Build from source (Node.js 22.20.0):

```bash
git clone https://github.com/knoobdev/jagentdesk.git && cd jagentdesk && npm install
npm run dev:server    # the daemon
npm run dev:app       # Expo client (iOS / Android / web)
npm run dev:desktop   # Electron desktop app
```

More: [development](docs/development.md) · [building releases](docs/building-releases.md) · [all docs](docs/README.md).

## Contributing

Contributions are welcome — please read [CONTRIBUTING.md](CONTRIBUTING.md) first. Maintainer:
**[knoobdev](https://github.com/knoobdev)**, with **Claude** (Anthropic) for feature development and engineering and
**DeepSeek** for engineering support.

## Acknowledgements

Huge thanks to **[Paseo](https://github.com/getpaseo/paseo)** and its contributors — JAgentDesk is an independently developed
fork of Paseo and keeps up with it.

## License

AGPL-3.0-or-later. See [LICENSE](LICENSE).
