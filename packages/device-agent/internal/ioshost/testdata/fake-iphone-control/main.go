// Fake iphone-control for the iOS host contract test. It behaves like the
// real iphone-control 0.3.3 where the host depends on it (recorded in
// contract/*.json against a real iPhone, 2026-12-01):
//
//   - global --data-dir/--socket/--instance; --instance must name an instance
//     registered with `instance add` or it fails like the real one; unknown
//     options and subcommand arguments fail like clap does;
//   - `daemon` listens on --socket and answers JSON-line requests
//     ({"op":"daemon"} → the DeviceState JSON, unknown op → error);
//   - `mcp --local` serves tools/list from contract/tools-list.json and
//     rejects calls whose arguments the schema does not have;
//     iphone_list_devices and iphone_status answer text only;
//   - `login` and `sign` only record that they ran.
//
// One simulated iPhone whose home screen has a Clock icon; tapping it opens
// Clock. FAKE_IPHONE_STATE_FILE (optional) holds the DeviceState
// (needs_signing, needs_unlock, ready…; default ready) and is re-read on every
// request; FAKE_IPHONE_PROFILE_EXPIRES sets persisted.profile_expires.
package main

import (
	"bufio"
	"bytes"
	_ "embed"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"image"
	"image/color"
	"image/jpeg"
	"net"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"syscall"
)

//go:embed contract/tools-list.json
var toolsList []byte

const (
	udid  = "00008110-000000000000001E"
	model = "iPhone14,5"
	ios   = "18.5"
)

var (
	mu       sync.Mutex
	app      = "SpringBoard"
	selected = ""
)

func record(kind string, v map[string]any) {
	p := os.Getenv("FAKE_IPHONE_LOG")
	if p == "" {
		return
	}
	f, err := os.OpenFile(p, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600)
	if err != nil {
		return
	}
	defer f.Close()
	v["kind"] = kind
	b, _ := json.Marshal(v)
	f.Write(append(b, '\n'))
}

func die(code int, format string, a ...any) {
	fmt.Fprintf(os.Stderr, format+"\n", a...)
	os.Exit(code)
}

func main() {
	args := os.Args[1:]
	global := map[string]string{}
	for len(args) > 0 && strings.HasPrefix(args[0], "-") {
		a := args[0]
		if a == "--version" || a == "-V" {
			fmt.Println("iphone-control 0.3.3")
			return
		}
		name, val, hasVal := strings.Cut(a, "=")
		switch name {
		case "--data-dir", "--socket", "--instance":
		default:
			die(2, "error: unexpected argument '%s' found\n\nUsage: iphone-control [OPTIONS] [COMMAND]", a)
		}
		if !hasVal {
			if len(args) < 2 {
				die(2, "error: a value is required for '%s <VALUE>' but none was supplied", name)
			}
			val, args = args[1], args[1:]
		}
		global[name] = val
		args = args[1:]
	}
	if inst := global["--instance"]; inst != "" {
		home, _ := os.UserHomeDir()
		reg := filepath.Join(home, ".config", "iphone-control", "instances")
		if m, _ := filepath.Glob(filepath.Join(reg, inst+"*")); len(m) == 0 {
			die(1, "Error: 没有名叫 %s 的实例（登记目录 %s）；instance list 列出已有的", inst, reg)
		}
	}
	socket, dataDir := global["--socket"], global["--data-dir"]
	if len(args) == 0 {
		die(2, "Usage: iphone-control [OPTIONS] [COMMAND]")
	}
	cmd, rest := args[0], args[1:]
	allowed := map[string][]string{"daemon": nil, "mcp": {"--local"}, "login": nil, "sign": nil}
	flags, ok := allowed[cmd]
	if !ok {
		die(2, "error: unrecognized subcommand '%s'", cmd)
	}
	for _, r := range rest {
		known := false
		for _, f := range flags {
			known = known || r == f
		}
		if !known {
			die(2, "error: unexpected argument '%s' found\n\nUsage: iphone-control %s", r, cmd)
		}
	}
	switch cmd {
	case "daemon":
		record("cli", map[string]any{"cmd": cmd, "dataDir": dataDir, "socket": socket})
		daemon(socket)
	case "mcp":
		if len(rest) == 0 {
			die(1, "Error: 设置文件里没有 IPHONE_CONTROL_URL（fake: the host must pass --local）")
		}
		var d net.Dialer
		c, err := d.Dial("unix", socket)
		if err != nil {
			die(1, "Error: 连不上守护进程 %s: %v", socket, err)
		}
		c.Close()
		serveMCP()
	case "login", "sign":
		record("cli", map[string]any{"cmd": cmd, "dataDir": dataDir, "socket": socket})
		fmt.Println("fake", cmd, "ok")
	}
}

// ── daemon (control socket) ─────────────────────────────────────────────

func deviceState() string {
	if p := os.Getenv("FAKE_IPHONE_STATE_FILE"); p != "" {
		if b, err := os.ReadFile(p); err == nil && strings.TrimSpace(string(b)) != "" {
			return strings.TrimSpace(string(b))
		}
	}
	return "ready"
}

func daemonJSON() string {
	st := deviceState()
	dev := map[string]any{"udid": udid, "name": "Test iPhone", "product_type": model, "product_version": ios}
	var device any = dev
	devices := []any{dev}
	if st == "absent" {
		device, devices = nil, []any{}
	}
	var expires any
	if v := os.Getenv("FAKE_IPHONE_PROFILE_EXPIRES"); v != "" {
		n, _ := strconv.ParseInt(v, 10, 64)
		expires = n
	}
	b, _ := json.MarshalIndent(map[string]any{
		"version": "0.3.3", "pid": os.Getpid(), "maintenance": false, "state": map[string]any{"state": st},
		"device": device, "devices": devices, "display": nil, "pinned": nil, "pinned_by_env": false,
		"persisted": map[string]any{"team_id": nil, "wda_bundle": nil, "profile_expires": expires, "screen": nil,
			"screen_udid": nil, "last_resign": nil, "selected_udid": nil},
		"device_profile": "Missing", "native": false, "auto_unlock": false, "unlock_disabled": false,
		"notify_configured": false, "log_tail": []string{}, "task_opening": 0, "no_auto": false, "no_switch": false,
	}, "", "  ")
	return string(b)
}

func daemon(socket string) {
	_ = os.Remove(socket)
	ln, err := net.Listen("unix", socket)
	if err != nil {
		die(1, "Error: %v", err)
	}
	defer ln.Close()
	go func() {
		for {
			c, err := ln.Accept()
			if err != nil {
				return
			}
			go handleCtl(c)
		}
	}()
	sig := make(chan os.Signal, 1)
	signal.Notify(sig, os.Interrupt, syscall.SIGTERM)
	<-sig
	record("cli", map[string]any{"cmd": "daemon-exit"})
}

func handleCtl(c net.Conn) {
	defer c.Close()
	sc := bufio.NewScanner(c)
	sc.Buffer(make([]byte, 64<<10), 1<<20)
	for sc.Scan() {
		var req map[string]any
		var resp map[string]any
		switch err := json.Unmarshal(sc.Bytes(), &req); {
		case err != nil:
			resp = map[string]any{"kind": "error", "message": "请求格式错误：" + err.Error()}
		case req["op"] == nil:
			resp = map[string]any{"kind": "error", "message": "请求格式错误：missing field `op`"}
		case req["op"] == "daemon":
			resp = map[string]any{"kind": "text", "text": daemonJSON()}
		case req["op"] == "status":
			resp = map[string]any{"kind": "text", "text": statusText(), "outcome": map[string]any{}}
		default:
			resp = map[string]any{"kind": "error", "message": fmt.Sprintf("请求格式错误：unknown variant `%v`, expected one of `status`, `daemon`, `list_devices`, `select_device`", req["op"])}
		}
		b, _ := json.Marshal(resp)
		c.Write(append(b, '\n'))
	}
}

func statusText() string {
	if deviceState() == "needs_signing" {
		return "WDA 不可用(WDA 还没签名安装：运行 iphone-control sign)\n守护进程: WDA 还没签名安装：运行 iphone-control sign"
	}
	return "WDA 就绪"
}

// ── MCP ─────────────────────────────────────────────────────────────────

type toolDef struct {
	Name        string `json:"name"`
	InputSchema struct {
		Properties map[string]struct {
			Type string   `json:"type"`
			Enum []string `json:"enum"`
		} `json:"properties"`
		Required []string `json:"required"`
	} `json:"inputSchema"`
}

var tools = func() map[string]toolDef {
	var f struct {
		Tools []toolDef `json:"tools"`
	}
	if err := json.Unmarshal(toolsList, &f); err != nil {
		panic(err)
	}
	m := map[string]toolDef{}
	for _, t := range f.Tools {
		m[t.Name] = t
	}
	return m
}()

// checkArgs rejects what the recorded schema does not allow.
func checkArgs(t toolDef, a map[string]any) string {
	for k, v := range a {
		p, ok := t.InputSchema.Properties[k]
		if !ok {
			return fmt.Sprintf("%s: unknown argument %q", t.Name, k)
		}
		if len(p.Enum) > 0 {
			s, _ := v.(string)
			found := false
			for _, e := range p.Enum {
				found = found || e == s
			}
			if !found {
				return fmt.Sprintf("%s: %s must be one of %v", t.Name, k, p.Enum)
			}
		}
		switch p.Type {
		case "number", "integer":
			if _, ok := v.(float64); !ok {
				return fmt.Sprintf("%s: %s must be a number", t.Name, k)
			}
		case "string":
			if _, ok := v.(string); !ok {
				return fmt.Sprintf("%s: %s must be a string", t.Name, k)
			}
		case "boolean":
			if _, ok := v.(bool); !ok {
				return fmt.Sprintf("%s: %s must be a boolean", t.Name, k)
			}
		}
	}
	for _, r := range t.InputSchema.Required {
		if _, ok := a[r]; !ok {
			return fmt.Sprintf("%s: missing argument %q", t.Name, r)
		}
	}
	return ""
}

func screenshot() string {
	img := image.NewRGBA(image.Rect(0, 0, 390, 844))
	bg := color.RGBA{30, 30, 60, 255}
	if app == "com.apple.mobiletimer" {
		bg = color.RGBA{0, 0, 0, 255}
	}
	for y := 0; y < 844; y++ {
		for x := 0; x < 390; x++ {
			img.Set(x, y, bg)
		}
	}
	var buf bytes.Buffer
	jpeg.Encode(&buf, img, nil)
	return base64.StdEncoding.EncodeToString(buf.Bytes())
}

func elements() []map[string]any {
	if app == "com.apple.mobiletimer" {
		return []map[string]any{{"type": "Button", "label": "World Clock", "x": 20, "y": 780, "width": 80, "height": 50}}
	}
	return []map[string]any{
		{"type": "Icon", "label": "Clock", "x": 120, "y": 200, "width": 64, "height": 64},
		{"type": "Icon", "label": "Settings", "x": 220, "y": 200, "width": 64, "height": 64},
	}
}

func text(s string) []map[string]any { return []map[string]any{{"type": "text", "text": s}} }

func call(name string, a map[string]any) map[string]any {
	mu.Lock()
	defer mu.Unlock()
	record("tool", map[string]any{"tool": name, "args": a})
	ok := func(s string) map[string]any { return map[string]any{"content": text(s), "isError": false} }
	switch name {
	case "iphone_list_devices":
		return ok("接着 1 台,自动选(正在控制的那台断开才换):\n→ 正在控制 Test iPhone(" + model + " iOS " + ios + "," + udid + ") 自动解锁密码没设")
	case "iphone_status":
		return ok(statusText())
	case "iphone_select_device":
		selected, _ = a["device"].(string)
		return ok("已切换到 Test iPhone(" + model + " iOS " + ios + "," + udid + ")")
	case "iphone_screenshot":
		return map[string]any{"content": []map[string]any{{"type": "image", "data": screenshot(), "mimeType": "image/jpeg"},
			{"type": "text", "text": "390×844 点"}}, "isError": false}
	case "iphone_list_elements":
		els := elements()
		return map[string]any{"content": text(fmt.Sprintf("%d 个元素", len(els))), "isError": false,
			"structuredContent": map[string]any{"type": "elements", "elements": els, "incomplete": false, "matched_count": len(els), "truncated": false}}
	case "iphone_tap":
		x, _ := a["x"].(float64)
		y, _ := a["y"].(float64)
		if app == "SpringBoard" && x >= 120 && x <= 184 && y >= 200 && y <= 264 {
			app = "com.apple.mobiletimer"
		}
		return ok(fmt.Sprintf("已点击 (%v,%v)", x, y))
	case "iphone_launch_app":
		if a["app"] == "Clock" || a["app"] == "com.apple.mobiletimer" {
			app = "com.apple.mobiletimer"
		}
		return ok("已启动")
	case "iphone_press_button":
		if a["button"] == "home" {
			app = "SpringBoard"
		}
		return ok("已按下")
	case "iphone_wait_for":
		want, _ := a["text"].(string)
		for _, e := range elements() {
			if strings.Contains(strings.ToLower(e["label"].(string)), strings.ToLower(want)) {
				return ok("已出现「" + e["label"].(string) + "」")
			}
		}
		return map[string]any{"content": text("等待「" + want + "」超时 (timed out)"), "isError": true}
	}
	return ok("完成")
}

func serveMCP() {
	sc := bufio.NewScanner(os.Stdin)
	sc.Buffer(make([]byte, 1<<20), 16<<20)
	out := bufio.NewWriter(os.Stdout)
	for sc.Scan() {
		var req struct {
			ID     *int64          `json:"id"`
			Method string          `json:"method"`
			Params json.RawMessage `json:"params"`
		}
		if json.Unmarshal(sc.Bytes(), &req) != nil || req.ID == nil {
			continue
		}
		var result any
		var rpcErr any
		switch req.Method {
		case "initialize":
			result = map[string]any{"protocolVersion": "2025-06-18", "capabilities": map[string]any{"tools": map[string]any{}},
				"serverInfo": map[string]any{"name": "rmcp", "version": "3.11.0"}}
		case "tools/list":
			var f map[string]any
			json.Unmarshal(toolsList, &f)
			result = map[string]any{"tools": f["tools"]}
		case "tools/call":
			var p struct {
				Name      string         `json:"name"`
				Arguments map[string]any `json:"arguments"`
			}
			json.Unmarshal(req.Params, &p)
			t, ok := tools[p.Name]
			switch {
			case !ok:
				rpcErr = map[string]any{"code": -32602, "message": "tool not found: " + p.Name}
			case checkArgs(t, p.Arguments) != "":
				rpcErr = map[string]any{"code": -32602, "message": checkArgs(t, p.Arguments)}
			default:
				result = call(p.Name, p.Arguments)
			}
		default:
			rpcErr = map[string]any{"code": -32601, "message": "method not found"}
		}
		resp := map[string]any{"jsonrpc": "2.0", "id": *req.ID}
		if rpcErr != nil {
			resp["error"] = rpcErr
		} else {
			resp["result"] = result
		}
		b, _ := json.Marshal(resp)
		out.Write(append(b, '\n'))
		out.Flush()
	}
}
