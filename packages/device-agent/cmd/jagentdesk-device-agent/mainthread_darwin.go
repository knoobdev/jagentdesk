//go:build darwin

package main

import "runtime"

// The menu-bar icon (AppKit) must run on the process's main thread.
func init() { runtime.LockOSThread() }
