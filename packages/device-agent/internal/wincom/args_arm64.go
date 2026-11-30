//go:build windows

package wincom

import (
	"unsafe"

	"golang.org/x/sys/windows"
)

// CallWithGUID calls p with a GUID passed by value as the first argument. The ARM64 convention
// passes a 16-byte composite in two general registers, low half first.
//
//go:uintptrescapes
func CallWithGUID(p *windows.LazyProc, g windows.GUID, rest ...uintptr) uintptr {
	lo := *(*uint64)(unsafe.Pointer(&g))
	hi := *(*uint64)(unsafe.Add(unsafe.Pointer(&g), 8))
	args := append([]uintptr{uintptr(lo), uintptr(hi)}, rest...)
	r, _, _ := p.Call(args...)
	return r
}
