//go:build xvfb

package x11

import (
	"context"
	"testing"
	"time"
)

// Runs inside the Xvfb container (test/video): DISPLAY must point at a running server.
func TestCursorAndClipboardOnXvfb(t *testing.T) {
	ctx := context.Background()
	a, err := Open("")
	if err != nil {
		t.Fatal(err)
	}
	defer a.Close()
	b, err := Open("")
	if err != nil {
		t.Fatal(err)
	}
	defer b.Close()

	if err := a.MoveTo(ctx, 123, 45); err != nil {
		t.Fatal(err)
	}
	c, err := a.Cursor(ctx, true)
	if err != nil {
		t.Fatal(err)
	}
	if c.X != 123 || c.Y != 45 || c.Shape == "" || c.Image == nil || c.Image.Rect.Dx() == 0 {
		t.Fatalf("cursor %+v", c)
	}
	t.Logf("cursor shape %s %dx%d hot %d,%d", c.Shape, c.Image.Rect.Dx(), c.Image.Rect.Dy(), c.HotX, c.HotY)

	n0, ok, err := b.ChangeCount(ctx)
	if err != nil || !ok {
		t.Fatalf("change count: %v %v", ok, err)
	}
	if err := a.WriteText(ctx, "xin chào — clipboard"); err != nil {
		t.Fatal(err)
	}
	got, err := b.ReadText(ctx)
	if err != nil || got != "xin chào — clipboard" {
		t.Fatalf("read through the selection: %q %v", got, err)
	}
	deadline := time.Now().Add(2 * time.Second)
	for {
		n1, _, _ := b.ChangeCount(ctx)
		if n1 > n0 {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("the owner change was not counted")
		}
		time.Sleep(20 * time.Millisecond)
	}
	// b takes the clipboard; a lost it and reads b's text.
	if err := b.WriteText(ctx, "second"); err != nil {
		t.Fatal(err)
	}
	if got, err := a.ReadText(ctx); err != nil || got != "second" {
		t.Fatalf("after b took the clipboard: %q %v", got, err)
	}
}
