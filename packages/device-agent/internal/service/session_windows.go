//go:build windows

package service

import (
	"fmt"
	"os"
	"syscall"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/svc"
)

// RunService is the "service" subcommand: under the SCM (session 0) it keeps
// one agent running in the active console session, restarting it on logon,
// session switch or crash. Session 0 cannot see the desktop, so the agent
// itself always runs as the signed-in user.
func RunService() error {
	return svc.Run(ServiceName, &launcher{})
}

type launcher struct{}

var (
	wtsapi32                  = windows.NewLazySystemDLL("wtsapi32.dll")
	kernel32                  = windows.NewLazySystemDLL("kernel32.dll")
	procWTSGetActiveConsoleID = kernel32.NewProc("WTSGetActiveConsoleSessionId")
	procWTSQueryUserToken     = wtsapi32.NewProc("WTSQueryUserToken")
)

func (l *launcher) Execute(_ []string, req <-chan svc.ChangeRequest, status chan<- svc.Status) (bool, uint32) {
	status <- svc.Status{State: svc.StartPending}
	status <- svc.Status{State: svc.Running, Accepts: svc.AcceptStop | svc.AcceptShutdown | svc.AcceptSessionChange}
	var child *os.Process
	var childSession uint32 = 0xffffffff
	tick := time.NewTicker(5 * time.Second)
	defer tick.Stop()
	ensure := func() {
		r, _, _ := procWTSGetActiveConsoleID.Call()
		session := uint32(r)
		if session == 0xffffffff {
			return
		}
		if child != nil && childSession == session {
			if alive(child) {
				return
			}
		}
		if child != nil {
			_ = child.Kill()
			child = nil
		}
		p, err := startInSession(session)
		if err == nil {
			child, childSession = p, session
		}
	}
	ensure()
	for {
		select {
		case c := <-req:
			switch c.Cmd {
			case svc.Interrogate:
				status <- c.CurrentStatus
			case svc.Stop, svc.Shutdown:
				if child != nil {
					_ = child.Kill()
				}
				status <- svc.Status{State: svc.StopPending}
				return false, 0
			case svc.SessionChange:
				ensure()
			}
		case <-tick.C:
			ensure()
		}
	}
}

func alive(p *os.Process) bool {
	h, err := windows.OpenProcess(windows.SYNCHRONIZE, false, uint32(p.Pid))
	if err != nil {
		return false
	}
	defer windows.CloseHandle(h)
	ev, _ := windows.WaitForSingleObject(h, 0)
	return ev == uint32(windows.WAIT_TIMEOUT)
}

// startInSession launches "<exe> run" as the user signed in to session.
func startInSession(session uint32) (*os.Process, error) {
	var token windows.Token
	r, _, err := procWTSQueryUserToken.Call(uintptr(session), uintptr(unsafe.Pointer(&token)))
	if r == 0 {
		return nil, fmt.Errorf("WTSQueryUserToken: %w", err)
	}
	defer token.Close()
	var env *uint16
	if err := windows.CreateEnvironmentBlock(&env, token, false); err != nil {
		return nil, err
	}
	defer windows.DestroyEnvironmentBlock(env)
	exe, err := os.Executable()
	if err != nil {
		return nil, err
	}
	cmdline, _ := syscall.UTF16PtrFromString(fmt.Sprintf(`"%s" run`, exe))
	desktop, _ := syscall.UTF16PtrFromString(`winsta0\default`)
	si := windows.StartupInfo{Cb: uint32(unsafe.Sizeof(windows.StartupInfo{})), Desktop: desktop}
	var pi windows.ProcessInformation
	if err := windows.CreateProcessAsUser(token, nil, cmdline, nil, nil, false,
		windows.CREATE_UNICODE_ENVIRONMENT|windows.CREATE_NO_WINDOW, env, nil, &si, &pi); err != nil {
		return nil, err
	}
	windows.CloseHandle(pi.Thread)
	windows.CloseHandle(pi.Process)
	return os.FindProcess(int(pi.ProcessId))
}
