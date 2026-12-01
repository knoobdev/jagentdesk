//go:build !windows

package shell

import (
	"os"
	"os/exec"
	"syscall"

	"github.com/creack/pty"
)

type unixPTY struct{ *os.File }

func (p unixPTY) Resize(cols, rows int) error {
	return pty.Setsize(p.File, &pty.Winsize{Cols: uint16(cols), Rows: uint16(rows)})
}

func startPTY(cmd *exec.Cmd, cols, rows int) (ptyHandle, error) {
	f, err := pty.StartWithSize(cmd, &pty.Winsize{Cols: uint16(cols), Rows: uint16(rows)})
	if err != nil {
		return nil, err
	}
	return unixPTY{f}, nil
}

func terminalCommand(command string) *exec.Cmd { return jobCommand(command) }

func waitTerminal(cmd *exec.Cmd) { _ = cmd.Wait() }

// killTerminal signals the pty session's process group like a job.
func killTerminal(cmd *exec.Cmd, _ ptyHandle, signal string) error { return killProcess(cmd, signal) }

// setProcessGroup lets kill reach the whole job (sh -c children included).
func setProcessGroup(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
}

func killProcess(cmd *exec.Cmd, signal string) error {
	sig := map[string]syscall.Signal{"SIGINT": syscall.SIGINT, "SIGTERM": syscall.SIGTERM, "SIGKILL": syscall.SIGKILL}[signal]
	if sig == 0 {
		return errUnknownSignal
	}
	if cmd.Process == nil {
		return nil
	}
	// Negative pid = the process group started by setProcessGroup / the pty session.
	if err := syscall.Kill(-cmd.Process.Pid, sig); err != nil {
		return cmd.Process.Signal(sig)
	}
	return nil
}

func signalOf(ps *os.ProcessState) string {
	if ws, ok := ps.Sys().(syscall.WaitStatus); ok && ws.Signaled() {
		switch ws.Signal() {
		case syscall.SIGINT:
			return "SIGINT"
		case syscall.SIGTERM:
			return "SIGTERM"
		case syscall.SIGKILL:
			return "SIGKILL"
		}
		return ws.Signal().String()
	}
	return ""
}
