//go:build linux

package dialog

import (
	"context"
	"errors"
	"fmt"
	"os/exec"

	"jagentdesk/device-agent/internal/agent"
)

// Consent uses zenity, then kdialog. Neither installed → error, and the owner
// answers from the tray or the settings page instead.
func (Native) Consent(ctx context.Context, req agent.ConsentRequest) (bool, error) {
	title, body := Text(req)
	secs := int(req.Timeout.Seconds())
	if path, err := exec.LookPath("zenity"); err == nil {
		args := []string{"--question", "--title", title, "--text", body, "--ok-label", "Allow", "--cancel-label", "Deny", "--no-wrap"}
		if secs > 0 {
			args = append(args, "--timeout", fmt.Sprint(secs))
		}
		return run(ctx, exec.CommandContext(ctx, path, args...))
	}
	if path, err := exec.LookPath("kdialog"); err == nil {
		return run(ctx, exec.CommandContext(ctx, path, "--title", title, "--yes-label", "Allow", "--no-label", "Deny", "--yesno", body))
	}
	return false, errors.New("no dialog tool (zenity or kdialog) installed")
}

func run(ctx context.Context, cmd *exec.Cmd) (bool, error) {
	err := cmd.Run()
	if ctx.Err() != nil {
		return false, ctx.Err()
	}
	if err == nil {
		return true, nil
	}
	var ee *exec.ExitError
	if errors.As(err, &ee) {
		if ee.ExitCode() == 5 { // zenity timeout
			return false, context.DeadlineExceeded
		}
		return false, nil // Deny or closed
	}
	return false, err
}
