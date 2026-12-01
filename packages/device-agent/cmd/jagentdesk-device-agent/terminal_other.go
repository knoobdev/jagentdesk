//go:build !darwin && !linux

package main

import "errors"

func openTerminal(string) error { return errors.New("iPhone/iPad host mode needs macOS or Linux") }
