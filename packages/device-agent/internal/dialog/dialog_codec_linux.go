//go:build linux

package dialog

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"strings"
)

// Confirm asks a yes/no question with the given button labels (the OpenH264 consent, ADR-0077
// §2): zenity, then kdialog. Neither installed → error; the owner uses the CLI instead.
func Confirm(ctx context.Context, title, body, ok, cancel string) (bool, error) {
	if path, err := exec.LookPath("zenity"); err == nil {
		return run(ctx, exec.CommandContext(ctx, path, "--question", "--title", title, "--text", escapeMarkup(body),
			"--ok-label", ok, "--cancel-label", cancel, "--width", "460"))
	}
	if path, err := exec.LookPath("kdialog"); err == nil {
		return run(ctx, exec.CommandContext(ctx, path, "--title", title, "--yes-label", ok, "--no-label", cancel, "--yesno", body))
	}
	return false, errors.New("no dialog tool (zenity or kdialog) installed")
}

// ShowText shows a long text read-only (About / Licenses).
func ShowText(ctx context.Context, title, text string) error {
	if path, err := exec.LookPath("zenity"); err == nil {
		cmd := exec.CommandContext(ctx, path, "--text-info", "--title", title, "--width", "680", "--height", "560")
		cmd.Stdin = strings.NewReader(text)
		_ = cmd.Run() // closing the window is the only answer
		return nil
	}
	if path, err := exec.LookPath("kdialog"); err == nil {
		f, err := os.CreateTemp("", "jagentdesk-licenses-*.txt")
		if err != nil {
			return err
		}
		defer os.Remove(f.Name())
		if _, err := f.WriteString(text); err != nil {
			f.Close()
			return err
		}
		f.Close()
		_ = exec.CommandContext(ctx, path, "--title", title, "--textbox", f.Name(), "680", "560").Run()
		return nil
	}
	return errors.New("no dialog tool (zenity or kdialog) installed")
}

// zenity --question reads Pango markup.
func escapeMarkup(s string) string {
	return strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;").Replace(s)
}
