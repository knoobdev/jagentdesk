# Security

JAgentDesk is local-first. A daemon runs on the work machine and manages coding-agent
processes. Desktop and mobile clients connect through Tailscale or the encrypted
relay described in [docs/relay.md](docs/relay.md).

## Connection security

- Tailscale supplies the network path and WireGuard node authentication.
- A node being present in the tailnet is not enough to control the daemon.
- Pairing offers contain the daemon public identity and available connection routes.
- On either remote path, the client enters the six-digit code shown by the desktop
  pairing request and signs the daemon challenge with its device key.
- The daemon signs and verifies the pairing transcript before registering the device.
- Each pending request has its own code and expiry; accepting or cancelling a request updates the
  desktop pairing surface immediately.
- A saved host has one daemon key. A pairing link for a saved host with another key shows the
  saved and new key fingerprints and a warning before anything changes. Approving it removes
  every relay and Tailscale route to the old key, so nothing keeps talking to the old identity.
  If you did not reset JAgentDesk on that host, cancel: someone may be impersonating it.

## Local daemon boundary

The daemon binds to the configured local or Tailscale address. When a password is configured,
HTTP requests require a bearer token and WebSocket upgrades require the matching protocol token.
Connected clients are trusted operators of the daemon user, so protect the Tailscale account,
daemon password, pairing links, and auth keys.

The file API (read, list, watch, write, download tokens, path suggestions) refuses daemon secrets
in `$JAGENTDESK_HOME` for every client, owners included: `daemon-keypair.json`,
`local-credential`, `hosts.json`, `hub-relationship*`, `hub-credentials.json`,
`push-tokens.json`, `paired-devices.json`, `terminal-worker/`, and the `secret.key` /
`secrets.json` pair of every encrypted secret store (built-in features, bots, custom providers,
databases). Paths are checked after `..` and symlinks resolve. Owners (`daemon.manage` and
`access.manage`) can still open other files there, such as `config.json` and `daemon.log`. Scoped
clients reach only `worktrees/` (or the configured worktrees root inside the home), `uploads/`,
`jagentdesk-attachments/`, `desktop-attachments/` and `plans/`. Agents and terminals run as the
daemon user and are not affected.

## Agent credentials

JAgentDesk starts provider CLIs in the local user context. Provider credentials stay with those
CLIs; the application does not collect or forward provider API keys.

## Reporting

Keep pairing links, six-digit codes, Tailscale auth keys, daemon passwords, and diagnostic output
private. Report a suspected vulnerability through the private channel agreed by the project owner.
