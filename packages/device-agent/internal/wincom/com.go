//go:build windows

// Package wincom is the little COM plumbing the Windows video code needs without cgo: calling a
// method through an object's vtable, HRESULT errors, GUID parsing and a goroutine that owns an
// OS thread with COM initialized (Media Foundation and DXGI objects are used from that thread
// only). Method indices are vtable slots counted from IUnknown (QueryInterface = 0); each caller
// lists the slots it uses next to the interface's IDL order.
package wincom

import (
	"fmt"
	"runtime"
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows"
)

// HRESULT is a failed COM call.
type HRESULT uint32

func (h HRESULT) Error() string { return fmt.Sprintf("HRESULT 0x%08X", uint32(h)) }

// HR turns a returned HRESULT into an error (nil for S_OK, S_FALSE and other successes).
func HR(r uintptr) error {
	if int32(uint32(r)) < 0 {
		return HRESULT(uint32(r))
	}
	return nil
}

// Is reports whether err is the HRESULT code.
func Is(err error, code uint32) bool {
	h, ok := err.(HRESULT)
	return ok && uint32(h) == code
}

func method(obj unsafe.Pointer, slot int) uintptr {
	vtbl := *(*unsafe.Pointer)(obj)
	return *(*uintptr)(unsafe.Add(vtbl, slot*int(unsafe.Sizeof(uintptr(0)))))
}

// Call invokes vtable slot `slot` of obj with obj as `this`. Like windows.LazyProc.Call, pointers
// converted to uintptr in the argument list stay alive (and on the heap) for the call.
//
//go:uintptrescapes
func Call(obj unsafe.Pointer, slot int, args ...uintptr) uintptr {
	all := make([]uintptr, 0, len(args)+1)
	all = append(all, uintptr(obj))
	all = append(all, args...)
	r, _, _ := syscall.SyscallN(method(obj, slot), all...)
	return r
}

// CallHR is Call with the result as an error.
//
//go:uintptrescapes
func CallHR(obj unsafe.Pointer, slot int, args ...uintptr) error { return HR(Call(obj, slot, args...)) }

// Release drops one reference; nil is fine.
func Release(obj unsafe.Pointer) {
	if obj != nil {
		Call(obj, 2)
	}
}

// QueryInterface returns obj's iid interface (one reference) or an error.
func QueryInterface(obj unsafe.Pointer, iid *windows.GUID) (unsafe.Pointer, error) {
	var out unsafe.Pointer
	if err := CallHR(obj, 0, uintptr(unsafe.Pointer(iid)), uintptr(unsafe.Pointer(&out))); err != nil {
		return nil, err
	}
	return out, nil
}

// GUID parses "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" and panics on a typo (package-level vars).
func GUID(s string) windows.GUID {
	g, err := windows.GUIDFromString("{" + s + "}")
	if err != nil {
		panic(err)
	}
	return g
}

// Thread runs functions on one locked OS thread with COM initialized (multithreaded apartment).
type Thread struct {
	calls chan func()
	done  chan struct{}
}

// NewThread starts the thread; Stop ends it.
func NewThread() *Thread {
	t := &Thread{calls: make(chan func()), done: make(chan struct{})}
	ready := make(chan struct{})
	go func() {
		runtime.LockOSThread()
		defer runtime.UnlockOSThread()
		defer close(t.done)
		const coinitMultithreaded = 0x0
		hr := windows.CoInitializeEx(0, coinitMultithreaded)
		close(ready)
		if hr == nil {
			defer windows.CoUninitialize()
		}
		for f := range t.calls {
			f()
		}
	}()
	<-ready
	return t
}

// Do runs f on the thread and waits for it.
func (t *Thread) Do(f func()) {
	finished := make(chan struct{})
	t.calls <- func() {
		defer close(finished)
		f()
	}
	<-finished
}

// Stop ends the thread after pending calls.
func (t *Thread) Stop() {
	close(t.calls)
	<-t.done
}
