//go:build linux

// Package linuxopen opens URLs and apps in the owner's desktop session.
package linuxopen

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
)

type Opener struct{}

func detached(name string, args ...string) error {
	cmd := exec.Command(name, args...)
	cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
	cmd.Stdin, cmd.Stdout, cmd.Stderr = nil, nil, nil
	if err := cmd.Start(); err != nil {
		return err
	}
	go func() { _ = cmd.Wait() }()
	return nil
}

func (Opener) OpenURL(_ context.Context, raw string) error {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme == "" {
		return fmt.Errorf("not a URL: %q", raw)
	}
	switch strings.ToLower(u.Scheme) {
	case "http", "https", "mailto", "file":
	default:
		return fmt.Errorf("refusing to open %s: links", u.Scheme)
	}
	return detached("xdg-open", raw)
}

// OpenApp accepts a command in PATH, an absolute executable, or the name /
// desktop-file id of an installed application ("Text Editor", "org.gnome.TextEditor").
func (Opener) OpenApp(_ context.Context, app string) error {
	app = strings.TrimSpace(app)
	if app == "" {
		return errors.New("app is empty")
	}
	if filepath.IsAbs(app) {
		return detached(app)
	}
	if p, err := exec.LookPath(app); err == nil {
		return detached(p)
	}
	if id := findDesktopFile(app); id != "" {
		if p, err := exec.LookPath("gtk-launch"); err == nil {
			return detached(p, id)
		}
		if p, err := exec.LookPath("gio"); err == nil {
			return detached(p, "launch", desktopPath(id))
		}
	}
	return fmt.Errorf("no installed application matches %q", app)
}

func dataDirs() []string {
	dirs := []string{}
	if d := os.Getenv("XDG_DATA_HOME"); d != "" {
		dirs = append(dirs, d)
	} else if h, err := os.UserHomeDir(); err == nil {
		dirs = append(dirs, filepath.Join(h, ".local/share"))
	}
	xdg := os.Getenv("XDG_DATA_DIRS")
	if xdg == "" {
		xdg = "/usr/local/share:/usr/share"
	}
	return append(dirs, strings.Split(xdg, ":")...)
}

var desktopPaths = map[string]string{}

func desktopPath(id string) string { return desktopPaths[id] }

func findDesktopFile(app string) string {
	want := strings.ToLower(strings.TrimSuffix(app, ".desktop"))
	for _, d := range dataDirs() {
		entries, _ := filepath.Glob(filepath.Join(d, "applications", "*.desktop"))
		for _, p := range entries {
			id := strings.TrimSuffix(filepath.Base(p), ".desktop")
			if strings.ToLower(id) == want {
				desktopPaths[id] = p
				return id
			}
			if name := desktopName(p); name != "" && strings.ToLower(name) == want {
				desktopPaths[id] = p
				return id
			}
		}
	}
	return ""
}

func desktopName(path string) string {
	f, err := os.Open(path)
	if err != nil {
		return ""
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	inEntry := false
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if strings.HasPrefix(line, "[") {
			inEntry = line == "[Desktop Entry]"
			continue
		}
		if inEntry && strings.HasPrefix(line, "Name=") {
			return strings.TrimPrefix(line, "Name=")
		}
	}
	return ""
}
