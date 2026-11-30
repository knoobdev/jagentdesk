//go:build darwin

package dialog

import (
	"context"
	"fmt"
	"os/exec"
	"strings"

	"jagentdesk/device-agent/internal/agent"
)

func applescriptString(s string) string {
	return `"` + strings.NewReplacer(`\`, `\\`, `"`, `\"`).Replace(s) + `"`
}

// Consent uses AppleScript's display dialog (no extra permission needed).
func (Native) Consent(ctx context.Context, req agent.ConsentRequest) (bool, error) {
	title, body := Text(req)
	script := fmt.Sprintf(`display dialog %s with title %s buttons {"Deny", "Allow"} default button "Allow" cancel button "Deny" with icon caution giving up after %d`,
		applescriptString(body), applescriptString(title), max(1, int(req.Timeout.Seconds())))
	out, err := exec.CommandContext(ctx, "/usr/bin/osascript", "-e", script).Output()
	if ctx.Err() != nil {
		return false, ctx.Err()
	}
	if err != nil {
		return false, nil // "Deny" is the cancel button → osascript exits 1
	}
	s := string(out)
	if strings.Contains(s, "gave up:true") {
		return false, context.DeadlineExceeded
	}
	return strings.Contains(s, "button returned:Allow"), nil
}
