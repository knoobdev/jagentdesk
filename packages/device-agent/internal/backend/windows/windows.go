//go:build windows

package windows

import (
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"net/url"
	"os/exec"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows"

	"jagentdesk/device-agent/internal/platform"
)

var (
	user32  = windows.NewLazySystemDLL("user32.dll")
	gdi32   = windows.NewLazySystemDLL("gdi32.dll")
	shcore  = windows.NewLazySystemDLL("shcore.dll")
	shell32 = windows.NewLazySystemDLL("shell32.dll")

	pSetProcessDpiAwarenessContext = user32.NewProc("SetProcessDpiAwarenessContext")
	pEnumDisplayMonitors           = user32.NewProc("EnumDisplayMonitors")
	pGetMonitorInfoW               = user32.NewProc("GetMonitorInfoW")
	pGetSystemMetrics              = user32.NewProc("GetSystemMetrics")
	pSendInput                     = user32.NewProc("SendInput")
	pVkKeyScanW                    = user32.NewProc("VkKeyScanW")
	pGetDC                         = user32.NewProc("GetDC")
	pReleaseDC                     = user32.NewProc("ReleaseDC")
	pCreateCompatibleDC            = gdi32.NewProc("CreateCompatibleDC")
	pCreateDIBSection              = gdi32.NewProc("CreateDIBSection")
	pSelectObject                  = gdi32.NewProc("SelectObject")
	pBitBlt                        = gdi32.NewProc("BitBlt")
	pStretchBlt                    = gdi32.NewProc("StretchBlt")
	pSetStretchBltMode             = gdi32.NewProc("SetStretchBltMode")
	pSetBrushOrgEx                 = gdi32.NewProc("SetBrushOrgEx")
	pDeleteObject                  = gdi32.NewProc("DeleteObject")
	pDeleteDC                      = gdi32.NewProc("DeleteDC")
	pGetDpiForMonitor              = shcore.NewProc("GetDpiForMonitor")
	pShellExecuteW                 = shell32.NewProc("ShellExecuteW")
)

//go:embed uia.ps1
var uiaScript string

// Win is the Windows backend. It runs in the signed-in user's session (the
// service launches it there); session 0 cannot see the desktop.
type Win struct {
	mu sync.Mutex
	// dx is the DXGI Desktop Duplication path of CaptureScaled (dxgi.go).
	dx dxgiCapture
	// Smooth-scroll remainders (ScrollPixels).
	wheelMu        sync.Mutex
	wheelX, wheelY WheelAccumulator
}

var dpiOnce sync.Once

// New makes the process per-monitor DPI aware so every coordinate is physical pixels.
func New() *Win {
	dpiOnce.Do(func() {
		const perMonitorV2 = ^uintptr(3) // DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = (HANDLE)-4
		_, _, _ = pSetProcessDpiAwarenessContext.Call(perMonitorV2)
	})
	return &Win{}
}

func (w *Win) Backend() platform.Backend {
	return platform.Backend{Name: "windows", Screen: w, Input: w, A11y: w, Opener: w, Cursor: w, Clipboard: w, Close: func() error { return nil }}
}

type rect struct{ Left, Top, Right, Bottom int32 }

type monitorInfoEx struct {
	Size    uint32
	Monitor rect
	Work    rect
	Flags   uint32
	Device  [32]uint16
}

// The EnumDisplayMonitors callback is registered once for the process. syscall.NewCallback keeps
// every distinct function value forever and the runtime aborts the process after 2000 of them
// ("too many callback functions"); a closure made per call registered a new one each time, and the
// live view, which enumerates displays for every frame, crashed the agent after 2–4 minutes
// (the device then dropped off the relay until the service restarted it).
var (
	enumOnce sync.Once
	enumCB   uintptr
	enumMu   sync.Mutex
	enumOut  []platform.Display
)

func enumMonitor(hm, hdc, lprc, data uintptr) uintptr {
	mi := monitorInfoEx{Size: uint32(unsafe.Sizeof(monitorInfoEx{}))}
	if r, _, _ := pGetMonitorInfoW.Call(hm, uintptr(unsafe.Pointer(&mi))); r == 0 {
		return 1
	}
	scale := 1.0
	var dx, dy uint32
	if pGetDpiForMonitor.Find() == nil {
		if r, _, _ := pGetDpiForMonitor.Call(hm, 0, uintptr(unsafe.Pointer(&dx)), uintptr(unsafe.Pointer(&dy))); r == 0 && dx > 0 {
			scale = float64(dx) / 96
		}
	}
	enumOut = append(enumOut, platform.Display{
		ID: strconv.Itoa(len(enumOut)), Name: windows.UTF16ToString(mi.Device[:]), Scale: scale, Primary: mi.Flags&1 != 0,
		Bounds: platform.Rect{X: int(mi.Monitor.Left), Y: int(mi.Monitor.Top), W: int(mi.Monitor.Right - mi.Monitor.Left), H: int(mi.Monitor.Bottom - mi.Monitor.Top)},
	})
	return 1
}

func (w *Win) Displays(context.Context) ([]platform.Display, error) {
	enumOnce.Do(func() { enumCB = syscall.NewCallback(enumMonitor) })
	enumMu.Lock()
	defer enumMu.Unlock()
	enumOut = nil
	if r, _, err := pEnumDisplayMonitors.Call(0, 0, enumCB, 0); r == 0 {
		return nil, fmt.Errorf("windows: EnumDisplayMonitors: %v", err)
	}
	out := enumOut
	enumOut = nil
	if len(out) == 0 {
		return nil, errors.New("windows: no display (is the agent running in the user's session?)")
	}
	return out, nil
}

type bitmapInfoHeader struct {
	Size                         uint32
	Width, Height                int32
	Planes, BitCount             uint16
	Compression, SizeImage       uint32
	XPelsPerMeter, YPelsPerMeter int32
	ClrUsed, ClrImportant        uint32
}

// Capture copies the region with GDI BitBlt (CAPTUREBLT includes layered windows).
func (w *Win) Capture(ctx context.Context, displayID string, region *platform.Rect) (image.Image, error) {
	ds, err := w.Displays(ctx)
	if err != nil {
		return nil, err
	}
	var d *platform.Display
	for i := range ds {
		if ds[i].ID == displayID {
			d = &ds[i]
		}
	}
	if d == nil {
		return nil, fmt.Errorf("windows: display %s not found", displayID)
	}
	r := platform.Rect{W: d.Bounds.W, H: d.Bounds.H}
	if region != nil {
		r = region.Intersect(r)
	}
	if r.Empty() {
		return nil, errors.New("windows: empty region")
	}
	screen, _, _ := pGetDC.Call(0)
	if screen == 0 {
		return nil, fmt.Errorf("%w: no desktop DC (secure desktop or locked screen)", platform.ErrPermission)
	}
	defer pReleaseDC.Call(0, screen)
	mem, _, _ := pCreateCompatibleDC.Call(screen)
	defer pDeleteDC.Call(mem)
	bi := bitmapInfoHeader{Size: uint32(unsafe.Sizeof(bitmapInfoHeader{})), Width: int32(r.W), Height: -int32(r.H), Planes: 1, BitCount: 32}
	var bits unsafe.Pointer
	bmp, _, _ := pCreateDIBSection.Call(mem, uintptr(unsafe.Pointer(&bi)), 0, uintptr(unsafe.Pointer(&bits)), 0, 0)
	if bmp == 0 {
		return nil, errors.New("windows: CreateDIBSection failed")
	}
	defer pDeleteObject.Call(bmp)
	old, _, _ := pSelectObject.Call(mem, bmp)
	defer pSelectObject.Call(mem, old)
	const srcCopy, captureBlt = 0x00CC0020, 0x40000000
	if ok, _, err := pBitBlt.Call(mem, 0, 0, uintptr(r.W), uintptr(r.H), screen, uintptr(d.Bounds.X+r.X), uintptr(d.Bounds.Y+r.Y), srcCopy|captureBlt); ok == 0 {
		return nil, fmt.Errorf("windows: BitBlt: %v", err)
	}
	img := image.NewRGBA(image.Rect(0, 0, r.W, r.H))
	BGRAToRGBA(img.Pix, unsafe.Slice((*byte)(bits), r.W*r.H*4))
	return img, nil
}

// CaptureScaled fills dst with a whole display for the live view (platform.ScaledScreen): DXGI
// Desktop Duplication first (dxgi.go has the fallback rules), else GDI StretchBlt (HALFTONE)
// straight into dst's size, so the full-resolution desktop is never copied on the CPU.
func (w *Win) CaptureScaled(_ context.Context, d platform.Display, dst *image.RGBA) error {
	if w.dx.capture(d, dst) == nil {
		return nil
	}
	dw, dh := dst.Rect.Dx(), dst.Rect.Dy()
	if dw <= 0 || dh <= 0 {
		return errors.New("windows: empty target")
	}
	screen, _, _ := pGetDC.Call(0)
	if screen == 0 {
		return fmt.Errorf("%w: no desktop DC (secure desktop or locked screen)", platform.ErrPermission)
	}
	defer pReleaseDC.Call(0, screen)
	mem, _, _ := pCreateCompatibleDC.Call(screen)
	defer pDeleteDC.Call(mem)
	bi := bitmapInfoHeader{Size: uint32(unsafe.Sizeof(bitmapInfoHeader{})), Width: int32(dw), Height: -int32(dh), Planes: 1, BitCount: 32}
	var bits unsafe.Pointer
	bmp, _, _ := pCreateDIBSection.Call(mem, uintptr(unsafe.Pointer(&bi)), 0, uintptr(unsafe.Pointer(&bits)), 0, 0)
	if bmp == 0 {
		return errors.New("windows: CreateDIBSection failed")
	}
	defer pDeleteObject.Call(bmp)
	old, _, _ := pSelectObject.Call(mem, bmp)
	defer pSelectObject.Call(mem, old)
	const srcCopy, captureBlt, halftone = 0x00CC0020, 0x40000000, 4
	_, _, _ = pSetStretchBltMode.Call(mem, halftone)
	_, _, _ = pSetBrushOrgEx.Call(mem, 0, 0, 0)
	if ok, _, err := pStretchBlt.Call(mem, 0, 0, uintptr(dw), uintptr(dh), screen, uintptr(d.Bounds.X), uintptr(d.Bounds.Y),
		uintptr(d.Bounds.W), uintptr(d.Bounds.H), srcCopy|captureBlt); ok == 0 {
		return fmt.Errorf("windows: StretchBlt: %v", err)
	}
	BGRAToRGBA(dst.Pix, unsafe.Slice((*byte)(bits), dw*dh*4))
	return nil
}

// ---------------------------------------------------------------- input

type mouseInput struct {
	Dx, Dy                 int32
	MouseData, Flags, Time uint32
	ExtraInfo              uintptr
}

type keybdInput struct {
	Vk, Scan    uint16
	Flags, Time uint32
	ExtraInfo   uintptr
}

type input struct {
	Type  uint32
	_     uint32
	Union [32]byte
}

// INPUT is 40 bytes on 64-bit Windows; a mismatch fails the build.
var (
	_ [40 - unsafe.Sizeof(input{})]byte
	_ [unsafe.Sizeof(input{}) - 40]byte
	_ [32 - unsafe.Sizeof(mouseInput{})]byte
)

const (
	inputMouse    = 0
	inputKeyboard = 1

	mMove       = 0x0001
	mLeftDown   = 0x0002
	mLeftUp     = 0x0004
	mRightDown  = 0x0008
	mRightUp    = 0x0010
	mMiddleDown = 0x0020
	mMiddleUp   = 0x0040
	mWheel      = 0x0800
	mHWheel     = 0x1000
	mVirtual    = 0x4000
	mAbsolute   = 0x8000

	kExtended = 0x0001
	kUp       = 0x0002
	kUnicode  = 0x0004
)

func send(ins []input) error {
	if len(ins) == 0 {
		return nil
	}
	n, _, err := pSendInput.Call(uintptr(len(ins)), uintptr(unsafe.Pointer(&ins[0])), unsafe.Sizeof(input{}))
	if int(n) != len(ins) {
		return fmt.Errorf("windows: SendInput blocked (UIPI: the target runs elevated, or a secure desktop is active): %v", err)
	}
	return nil
}

func mouse(m mouseInput) input {
	in := input{Type: inputMouse}
	*(*mouseInput)(unsafe.Pointer(&in.Union[0])) = m
	return in
}

func key(k keybdInput) input {
	in := input{Type: inputKeyboard}
	*(*keybdInput)(unsafe.Pointer(&in.Union[0])) = k
	return in
}

func metric(i int) int {
	r, _, _ := pGetSystemMetrics.Call(uintptr(i))
	return int(int32(r))
}

func (w *Win) MoveTo(_ context.Context, x, y int) error {
	nx, ny := Normalize(x, y, metric(76), metric(77), metric(78), metric(79))
	return send([]input{mouse(mouseInput{Dx: nx, Dy: ny, Flags: mMove | mAbsolute | mVirtual})})
}

func (w *Win) Button(_ context.Context, b platform.Button, down bool) error {
	var f uint32
	switch b {
	case platform.ButtonRight:
		f = mRightUp
		if down {
			f = mRightDown
		}
	case platform.ButtonMiddle:
		f = mMiddleUp
		if down {
			f = mMiddleDown
		}
	default:
		f = mLeftUp
		if down {
			f = mLeftDown
		}
	}
	return send([]input{mouse(mouseInput{Flags: f})})
}

func (w *Win) Scroll(_ context.Context, dx, dy int) error {
	var ins []input
	if dy != 0 {
		ins = append(ins, mouse(mouseInput{Flags: mWheel, MouseData: uint32(int32(-dy * 120))}))
	}
	if dx != 0 {
		ins = append(ins, mouse(mouseInput{Flags: mHWheel, MouseData: uint32(int32(dx * 120))}))
	}
	return send(ins)
}

func (w *Win) Key(_ context.Context, k platform.Key, down bool) error {
	vk, ok, err := VK(k)
	if err != nil {
		return err
	}
	var ins []input
	shift := false
	if !ok {
		r, _, _ := pVkKeyScanW.Call(uintptr(k.Rune))
		if int16(r) == -1 {
			return fmt.Errorf("no key for %q on this keyboard layout; type it instead", string(k.Rune))
		}
		vk, shift = uint16(r&0xff), r&0x100 != 0
	}
	var flags uint32
	if !down {
		flags |= kUp
	}
	if IsExtended(vk) {
		flags |= kExtended
	}
	if shift && down {
		ins = append(ins, key(keybdInput{Vk: 0x10}))
	}
	ins = append(ins, key(keybdInput{Vk: vk, Flags: flags}))
	if shift && !down {
		ins = append(ins, key(keybdInput{Vk: 0x10, Flags: kUp}))
	}
	return send(ins)
}

// TypeText sends UTF-16 units with KEYEVENTF_UNICODE: any language, any layout.
func (w *Win) TypeText(ctx context.Context, text string) error {
	for _, u := range UTF16Units(text) {
		if err := ctx.Err(); err != nil {
			return err
		}
		var ins []input
		if u == 0 {
			ins = []input{key(keybdInput{Vk: 0x0D}), key(keybdInput{Vk: 0x0D, Flags: kUp})}
		} else {
			ins = []input{key(keybdInput{Scan: u, Flags: kUnicode}), key(keybdInput{Scan: u, Flags: kUnicode | kUp})}
		}
		if err := send(ins); err != nil {
			return err
		}
	}
	return nil
}

// ---------------------------------------------------------------- UIA

type uiaNode struct {
	Role     string     `json:"role"`
	Name     string     `json:"name"`
	Value    string     `json:"value"`
	App      string     `json:"app"`
	X        *float64   `json:"x"`
	Y        *float64   `json:"y"`
	W        *float64   `json:"w"`
	H        *float64   `json:"h"`
	Focused  bool       `json:"focused"`
	Enabled  *bool      `json:"enabled"`
	Children []*uiaNode `json:"children"`
}

func (w *Win) Tree(ctx context.Context, opts platform.TreeOptions) (*platform.Node, error) {
	max := opts.MaxNodes
	if max <= 0 {
		max = 2000
	}
	focused := "0"
	if opts.FocusedAppOnly {
		focused = "1"
	}
	script := "& {" + uiaScript + "} -MaxNodes " + strconv.Itoa(max) + " -FocusedOnly " + focused
	cmd := exec.CommandContext(ctx, "powershell.exe", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", "-")
	cmd.Stdin = strings.NewReader(script)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: 0x08000000}
	out, err := cmd.Output()
	if err != nil {
		return nil, fmt.Errorf("windows: UI Automation: %v", err)
	}
	var apps []*uiaNode
	if err := json.Unmarshal(out, &apps); err != nil {
		return nil, fmt.Errorf("windows: UI Automation output: %v", err)
	}
	var conv func(u *uiaNode) *platform.Node
	conv = func(u *uiaNode) *platform.Node {
		n := &platform.Node{Role: u.Role, Name: u.Name, Value: u.Value, App: u.App, Focused: u.Focused, Enabled: u.Enabled}
		if u.X != nil && u.Y != nil && u.W != nil && u.H != nil {
			n.Bounds = &platform.Rect{X: int(*u.X), Y: int(*u.Y), W: int(*u.W), H: int(*u.H)}
		}
		for _, c := range u.Children {
			n.Children = append(n.Children, conv(c))
		}
		return n
	}
	root := &platform.Node{Role: "desktop", Name: "desktop"}
	for _, a := range apps {
		root.Children = append(root.Children, conv(a))
	}
	return platform.FilterTree(root, platform.TreeOptions{Filter: opts.Filter, MaxNodes: max}), nil
}

// ---------------------------------------------------------------- open

func shellExecute(target string) error {
	verb, _ := windows.UTF16PtrFromString("open")
	t, _ := windows.UTF16PtrFromString(target)
	r, _, _ := pShellExecuteW.Call(0, uintptr(unsafe.Pointer(verb)), uintptr(unsafe.Pointer(t)), 0, 0, 1)
	if r <= 32 {
		return fmt.Errorf("windows: cannot open %q (code %d)", target, r)
	}
	return nil
}

func (w *Win) OpenURL(_ context.Context, raw string) error {
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https" && u.Scheme != "mailto") {
		return fmt.Errorf("refusing to open %q", raw)
	}
	return shellExecute(raw)
}

// OpenApp resolves names through App Paths ("notepad", "winword") or a full path.
func (w *Win) OpenApp(_ context.Context, app string) error {
	if strings.ContainsAny(app, "\"&|<>^") {
		return fmt.Errorf("invalid app name %q", app)
	}
	return shellExecute(app)
}
