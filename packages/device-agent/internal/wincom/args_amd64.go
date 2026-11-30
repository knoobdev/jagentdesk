//go:build windows

package wincom

import (
	"sync"
	"unsafe"

	"golang.org/x/sys/windows"
)

var (
	guidMu      sync.Mutex
	guidScratch windows.GUID // a global: never moves, unlike a stack copy turned into a uintptr
)

// CallWithGUID calls p with a GUID passed by value as the first argument. The x64 convention
// passes structs larger than 8 bytes by reference to a caller-owned copy.
//
//go:uintptrescapes
func CallWithGUID(p *windows.LazyProc, g windows.GUID, rest ...uintptr) uintptr {
	guidMu.Lock()
	defer guidMu.Unlock()
	guidScratch = g
	args := append([]uintptr{uintptr(unsafe.Pointer(&guidScratch))}, rest...)
	r, _, _ := p.Call(args...)
	return r
}
