//go:build !windows

package main

import (
	"errors"
	"os"
	"path/filepath"
	"syscall"
)

var lockFile *os.File

// lockSingleInstance holds an exclusive lock on <home>/agent.lock for the process lifetime.
func lockSingleInstance(home string) error {
	f, err := os.OpenFile(filepath.Join(home, "agent.lock"), os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		return err
	}
	if err := syscall.Flock(int(f.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
		f.Close()
		return errors.New("another device agent is already running with this --home")
	}
	lockFile = f
	return nil
}
