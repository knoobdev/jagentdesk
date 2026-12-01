//go:build !windows

package files

// transientRenameErr: a rename on Unix does not fail because another process
// has the file open.
func transientRenameErr(error) bool { return false }
