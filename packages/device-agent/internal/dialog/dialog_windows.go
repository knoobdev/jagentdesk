//go:build windows

package dialog

import (
	"context"
	"syscall"
	"unsafe"

	"jagentdesk/device-agent/internal/agent"
)

var (
	user32            = syscall.NewLazyDLL("user32.dll")
	messageBoxTimeout = user32.NewProc("MessageBoxTimeoutW")
)

const (
	mbYesNo         = 0x00000004
	mbIconWarning   = 0x00000030
	mbTopMost       = 0x00040000
	mbSetForeground = 0x00010000
	idYes           = 6
	idTimeout       = 32000
)

// Consent uses MessageBoxTimeoutW (user32, present since Windows XP) so the
// dialog closes itself when the daemon stops waiting.
func (Native) Consent(ctx context.Context, req agent.ConsentRequest) (bool, error) {
	title, body := Text(req)
	body += "\n\nYes = Allow, No = Deny"
	t, _ := syscall.UTF16PtrFromString(title)
	b, _ := syscall.UTF16PtrFromString(body)
	type res struct {
		r   uintptr
		err error
	}
	done := make(chan res, 1)
	go func() {
		r, _, err := messageBoxTimeout.Call(0, uintptr(unsafe.Pointer(b)), uintptr(unsafe.Pointer(t)),
			mbYesNo|mbIconWarning|mbTopMost|mbSetForeground, 0, uintptr(req.Timeout.Milliseconds()))
		done <- res{r, err}
	}()
	select {
	case r := <-done:
		if r.r == 0 {
			return false, r.err
		}
		if r.r == idTimeout {
			return false, context.DeadlineExceeded
		}
		return r.r == idYes, nil
	case <-ctx.Done():
		return false, ctx.Err()
	}
}
