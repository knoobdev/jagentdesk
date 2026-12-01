//go:build windows

package shell

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"strconv"
	"sync"
	"sync/atomic"
	"syscall"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

var (
	kernel32                  = windows.NewLazySystemDLL("kernel32.dll")
	procCreatePseudoConsole   = kernel32.NewProc("CreatePseudoConsole")
	procSetConsoleCtrlHandler = kernel32.NewProc("SetConsoleCtrlHandler")
	// ctrlCFlagMu serializes the flip of the process-wide Ctrl+C flag.
	ctrlCFlagMu sync.Mutex
)

// consoleIgnoreCtrlC is the "ignore Ctrl+C" bit in
// RTL_USER_PROCESS_PARAMETERS.ConsoleFlags, the flag that
// SetConsoleCtrlHandler(NULL, TRUE) and CREATE_NEW_PROCESS_GROUP set.
const consoleIgnoreCtrlC = 1

// ignoresCtrlC reports whether this process carries the inherited
// "ignore Ctrl+C" flag.
func ignoresCtrlC() bool {
	return windows.RtlGetCurrentPeb().ProcessParameters.ConsoleFlags&consoleIgnoreCtrlC != 0
}

// withCtrlCEnabled runs start with the "ignore Ctrl+C" flag cleared. Every
// child inherits that flag, and an agent started by a launcher, service host
// or CI runner that created it in a new process group carries it. A shell
// that inherits it, and every command it runs, ignores the Ctrl+C typed into
// its console. The flag is restored afterwards.
func withCtrlCEnabled(start func() error) error {
	ctrlCFlagMu.Lock()
	defer ctrlCFlagMu.Unlock()
	if !ignoresCtrlC() {
		return start()
	}
	_, _, _ = procSetConsoleCtrlHandler.Call(0, 0)
	defer procSetConsoleCtrlHandler.Call(0, 1)
	return start()
}

// errNoConPTY: ConPTY arrived in Windows 10 1809; older systems keep the
// pre-ConPTY answer.
var errNoConPTY = errors.New("interactive terminals need Windows 10 version 1809 or later; run the command without pty")

// terminalCommand is what a pty start runs. The Shell tab ("" or the daemon's
// "powershell.exe -NoLogo") gets pwsh, Windows PowerShell or cmd.exe in UTF-8
// and the user's home; any other command runs through cmd.exe /c.
func terminalCommand(command string) *exec.Cmd {
	if !isInteractiveShellRequest(command) {
		cmdPath := os.Getenv("ComSpec")
		if cmdPath == "" {
			cmdPath = os.Getenv("SystemRoot") + `\System32\cmd.exe`
		}
		return &exec.Cmd{Path: cmdPath, Args: []string{cmdPath}, SysProcAttr: &syscall.SysProcAttr{CmdLine: cmdJobLine(cmdPath, command)}}
	}
	sh := pickWindowsShell(exec.LookPath, os.Getenv, func(p string) bool {
		fi, err := os.Stat(p)
		return err == nil && fi.Mode().IsRegular()
	})
	cmd := &exec.Cmd{Path: sh.Path, Args: sh.Args}
	if home, err := os.UserHomeDir(); err == nil {
		cmd.Dir = home
	}
	return cmd
}

// conPTY is a pseudo console with its two pipe ends. The console closes when
// the shell exits (output reaches EOF only after ClosePseudoConsole) or on
// kill; Close also releases the pipes once the reader is done.
type conPTY struct {
	in, out  *os.File
	mu       sync.Mutex
	hpc      windows.Handle
	closed   bool
	lastRead atomic.Int64 // unix nanos of the last output
	once     sync.Once
}

func (p *conPTY) Read(b []byte) (int, error) {
	n, err := p.out.Read(b)
	if n > 0 {
		p.lastRead.Store(time.Now().UnixNano())
	}
	return n, err
}

func (p *conPTY) Write(b []byte) (int, error) { return p.in.Write(b) }

func (p *conPTY) Resize(cols, rows int) error {
	c, r := consoleSize(cols, rows)
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.closed {
		return errors.New("terminal closed")
	}
	return windows.ResizePseudoConsole(p.hpc, windows.Coord{X: c, Y: r})
}

// closeConsole ends the pseudo console, which ends every process still
// attached to it and lets the output pipe reach EOF. It can block until the
// output is drained, so never call it while holding a lock the reader needs.
func (p *conPTY) closeConsole() {
	p.mu.Lock()
	if p.closed {
		p.mu.Unlock()
		return
	}
	p.closed = true
	p.mu.Unlock()
	windows.ClosePseudoConsole(p.hpc)
}

func (p *conPTY) Close() error {
	p.closeConsole()
	p.once.Do(func() {
		p.in.Close()
		p.out.Close()
	})
	return nil
}

// closeAfterExit closes the console once the shell has exited and its last
// output has been read (conhost renders on a timer, so wait for a quiet pipe).
func (p *conPTY) closeAfterExit(proc windows.Handle) {
	_, _ = windows.WaitForSingleObject(proc, windows.INFINITE)
	windows.CloseHandle(proc)
	exited := time.Now()
	for time.Since(exited) < 2*time.Second {
		last := max(exited.UnixNano(), p.lastRead.Load())
		if time.Since(time.Unix(0, last)) >= 200*time.Millisecond {
			break
		}
		time.Sleep(50 * time.Millisecond)
	}
	p.closeConsole()
}

func startPTY(cmd *exec.Cmd, cols, rows int) (ptyHandle, error) {
	if procCreatePseudoConsole.Find() != nil {
		return nil, errNoConPTY
	}
	var inR, inW, outR, outW windows.Handle
	if err := windows.CreatePipe(&inR, &inW, nil, 0); err != nil {
		return nil, fmt.Errorf("pipe: %w", err)
	}
	if err := windows.CreatePipe(&outR, &outW, nil, 0); err != nil {
		windows.CloseHandle(inR)
		windows.CloseHandle(inW)
		return nil, fmt.Errorf("pipe: %w", err)
	}
	c, r := consoleSize(cols, rows)
	var hpc windows.Handle
	err := windows.CreatePseudoConsole(windows.Coord{X: c, Y: r}, inR, outW, 0, &hpc)
	// conhost holds its own copies of these ends.
	windows.CloseHandle(inR)
	windows.CloseHandle(outW)
	if err != nil {
		windows.CloseHandle(inW)
		windows.CloseHandle(outR)
		return nil, fmt.Errorf("CreatePseudoConsole: %w", err)
	}
	p := &conPTY{in: os.NewFile(uintptr(inW), "conpty-in"), out: os.NewFile(uintptr(outR), "conpty-out"), hpc: hpc}
	pi, err := createInConsole(cmd, hpc)
	if err != nil {
		p.Close()
		return nil, err
	}
	windows.CloseHandle(pi.Thread)
	// Our process handle keeps the pid from being reused until FindProcess
	// has opened its own.
	proc, err := os.FindProcess(int(pi.ProcessId))
	if err != nil {
		_ = windows.TerminateProcess(pi.Process, 1)
		windows.CloseHandle(pi.Process)
		p.Close()
		return nil, err
	}
	cmd.Process = proc
	go p.closeAfterExit(pi.Process)
	return p, nil
}

func createInConsole(cmd *exec.Cmd, hpc windows.Handle) (*windows.ProcessInformation, error) {
	attrs, err := windows.NewProcThreadAttributeList(1)
	if err != nil {
		return nil, err
	}
	defer attrs.Delete()
	// The attribute value is the HPCON itself, not a pointer to it.
	if err := attrs.Update(windows.PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE, *(*unsafe.Pointer)(unsafe.Pointer(&hpc)), unsafe.Sizeof(hpc)); err != nil {
		return nil, err
	}
	si := windows.StartupInfoEx{ProcThreadAttributeList: attrs.List()}
	si.Cb = uint32(unsafe.Sizeof(si))
	// Invalid std handles make the child use the pseudo console; otherwise it
	// can pick up the agent's own redirected stdout/stderr (service, log file).
	si.Flags = windows.STARTF_USESTDHANDLES
	si.StdInput, si.StdOutput, si.StdErr = windows.InvalidHandle, windows.InvalidHandle, windows.InvalidHandle

	line := ""
	if cmd.SysProcAttr != nil && cmd.SysProcAttr.CmdLine != "" {
		line = cmd.SysProcAttr.CmdLine
	} else {
		line = composeCommandLine(cmd.Args)
	}
	app, err := windows.UTF16PtrFromString(cmd.Path)
	if err != nil {
		return nil, err
	}
	cmdline, err := windows.UTF16PtrFromString(line)
	if err != nil {
		return nil, err
	}
	var dir *uint16
	if cmd.Dir != "" {
		if dir, err = windows.UTF16PtrFromString(cmd.Dir); err != nil {
			return nil, err
		}
	}
	var env *uint16
	if block := envBlock(cmd.Env); block != nil {
		env = &block[0]
	}
	var pi windows.ProcessInformation
	flags := uint32(windows.EXTENDED_STARTUPINFO_PRESENT | windows.CREATE_UNICODE_ENVIRONMENT)
	if err := withCtrlCEnabled(func() error {
		return windows.CreateProcess(app, cmdline, nil, nil, false, flags, env, dir, &si.StartupInfo, &pi)
	}); err != nil {
		return nil, fmt.Errorf("start %s: %w", cmd.Path, err)
	}
	return &pi, nil
}

// waitTerminal waits for a process started by startPTY (not by cmd.Start, so
// exec.Cmd.Wait does not apply).
func waitTerminal(cmd *exec.Cmd) {
	if ps, err := cmd.Process.Wait(); err == nil {
		cmd.ProcessState = ps
	}
}

// killTerminal: SIGINT is Ctrl+C typed into the console (what a terminal
// does); SIGTERM/SIGKILL end the process tree like a background job and close
// the console, which ends anything still attached to it.
func killTerminal(cmd *exec.Cmd, p ptyHandle, signal string) error {
	switch signal {
	case "SIGINT":
		_, err := p.Write([]byte{0x03})
		return err
	case "SIGTERM", "SIGKILL":
	default:
		return errUnknownSignal
	}
	err := killProcess(cmd, signal)
	if c, ok := p.(*conPTY); ok {
		// In the background: closing waits for the reader, and KillAll holds
		// the manager lock the reader needs.
		go c.closeConsole()
	}
	return err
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
