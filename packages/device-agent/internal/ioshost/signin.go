package ioshost

import (
	"os"
	"path/filepath"
	"strings"
)

// SignInScriptName is the script "Sign in with Apple ID…" opens in a
// terminal (.command so macOS Terminal runs it).
const SignInScriptName = "sign-in-with-apple-id.command"

func shQuote(s string) string { return "'" + strings.ReplaceAll(s, "'", `'\''`) + "'" }

// signInScript runs iphone-control's own `login` then `sign` against the
// agent's data dir and socket. The Apple ID, password and two-factor code are
// typed into the terminal only; the agent never reads or stores them.
func (h *Host) signInScript() string {
	ic := shQuote(h.binary()) + " --data-dir " + shQuote(h.dataDir()) + " --socket " + shQuote(h.socket())
	return `#!/bin/sh
# JAgentDesk Device Agent: sign in with your Apple ID for iPhone/iPad host mode.
# Written by the device agent. It runs iphone-control's own "login" and "sign"
# with the agent's data folder. Your Apple ID, password and two-factor code are
# typed into this window only; the device agent never sees or stores them.
unset ` + strings.Join(sidecarEnvDrop, " ") + `
ic() { ` + ic + ` "$@"; }
echo "JAgentDesk: sign in with Apple ID (iPhone/iPad host)"
echo
echo "Step 1 of 2: sign in with your Apple ID. A free Apple ID works."
if ic login; then
  echo
  echo "Step 2 of 2: sign WebDriverAgent and install it on the iPhone (keep it plugged in and unlocked)."
  if ic sign; then
    echo
    echo "Done. If the iPhone asks, open Settings > General > VPN & Device Management and trust your Apple ID."
  else
    echo
    echo "Signing did not finish. Fix the problem above, then choose \"Sign in with Apple ID...\" again."
  fi
else
  echo
  echo "Sign-in did not finish. Choose \"Sign in with Apple ID...\" in the tray menu to try again."
fi
echo
printf "Press Return to close this window. "
read _ignored
`
}

// WriteSignInScript writes the sign-in script into the agent's iOS folder
// and returns its path.
func (h *Host) WriteSignInScript() (string, error) {
	if err := os.MkdirAll(h.dir(), 0o700); err != nil {
		return "", err
	}
	p := filepath.Join(h.dir(), SignInScriptName)
	tmp := p + ".tmp"
	if err := os.WriteFile(tmp, []byte(h.signInScript()), 0o700); err != nil {
		return "", err
	}
	if err := os.Chmod(tmp, 0o700); err != nil {
		return "", err
	}
	return p, os.Rename(tmp, p)
}
