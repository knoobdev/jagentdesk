//go:build !windows

package service

import "errors"

// RunService exists only on Windows.
func RunService() error { return errors.New("the service subcommand is Windows-only") }
