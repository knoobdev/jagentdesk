//go:build !linux

package dialog

import (
	"context"
	"errors"
)

var errLinuxOnly = errors.New("this dialog is only used on Linux")

// Confirm is Linux-only (the OpenH264 consent); other OSes use their own H.264 encoder.
func Confirm(context.Context, string, string, string, string) (bool, error) {
	return false, errLinuxOnly
}

// ShowText is Linux-only (About / Licenses for OpenH264).
func ShowText(context.Context, string, string) error { return errLinuxOnly }
