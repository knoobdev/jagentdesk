//go:build windows

package files

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestRenameIntoPlaceWaitsForAnOpenHandle(t *testing.T) {
	dir := t.TempDir()
	from, to := filepath.Join(dir, ".f.jdpart"), filepath.Join(dir, "f")
	if err := os.WriteFile(from, []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	// Go opens files without FILE_SHARE_DELETE, like a scanner that blocks
	// the rename while it reads.
	held, err := os.Open(from)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(from, to); err == nil || !transientRenameErr(err) {
		t.Fatalf("rename of an open file: %v", err)
	}
	time.AfterFunc(300*time.Millisecond, func() { held.Close() })
	if err := renameIntoPlace(from, to); err != nil {
		t.Fatal(err)
	}
	if b, err := os.ReadFile(to); err != nil || string(b) != "x" {
		t.Fatalf("%q %v", b, err)
	}
}
