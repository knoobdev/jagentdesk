//go:build windows

package files

import (
	"errors"

	"golang.org/x/sys/windows"
)

// transientRenameErr: a virus scanner, the search indexer or a backup tool
// often opens a file right after it is written, and a rename of a file that
// another process holds open fails until that handle closes.
func transientRenameErr(err error) bool {
	return errors.Is(err, windows.ERROR_SHARING_VIOLATION) ||
		errors.Is(err, windows.ERROR_LOCK_VIOLATION) ||
		errors.Is(err, windows.ERROR_ACCESS_DENIED)
}
