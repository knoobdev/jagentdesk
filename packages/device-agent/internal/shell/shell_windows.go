//go:build windows

package shell

import (
	"errors"
	"os"
	"os/exec"
	"strconv"
	"syscall"
)

func startPTY(*exec.Cmd, int, int) (ptyHandle, error) {
	return nil, errors.New("interactive terminals are not available on Windows yet; run the command without pty")
}

func setProcessGroup(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{CreationFlags: syscall.CREATE_NEW_PROCESS_GROUP, HideWindow: true}
}

// killProcess ends the whole tree with taskkill; Windows has no SIGINT for a
// detached console job, so SIGINT/SIGTERM ask politely first and SIGKILL forces.
func killProcess(cmd *exec.Cmd, signal string) error {
	if cmd.Process == nil {
		return nil
	}
	args := []string{"/PID", strconv.Itoa(cmd.Process.Pid), "/T"}
	switch signal {
	case "SIGKILL":
		args = append(args, "/F")
	case "SIGINT", "SIGTERM":
	default:
		return errUnknownSignal
	}
	kill := exec.Command("taskkill", args...)
	kill.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	if err := kill.Run(); err != nil && signal != "SIGKILL" {
		return cmd.Process.Kill()
	}
	return nil
}

func signalOf(*os.ProcessState) string { return "" }
