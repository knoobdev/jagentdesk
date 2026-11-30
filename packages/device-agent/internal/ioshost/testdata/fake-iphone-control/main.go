// Fake iphone-control for the iOS host contract test: the documented CLI
// shape (global --data-dir/--socket/--instance, daemon, mcp --local,
// --version) and the documented MCP tool names and argument names
// (docs/tools.md of Derrors/iphone-control v0.3.3). One simulated iPhone
// whose home screen has a Clock icon; tapping it opens Clock.
package main

import (
	"bufio"
	"bytes"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"net"
	"os"
	"os/signal"
	"strings"
	"sync"
)

var (
	mu       sync.Mutex
	app      = "SpringBoard"
	selected = ""
)

func logCall(tool string, args map[string]any) {
	p := os.Getenv("FAKE_IPHONE_LOG")
	if p == "" {
		return
	}
	f, err := os.OpenFile(p, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600)
	if err != nil {
		return
	}
	defer f.Close()
	b, _ := json.Marshal(map[string]any{"tool": tool, "args": args})
	f.Write(append(b, '\n'))
}

func main() {
	args := os.Args[1:]
	socket := ""
	for len(args) > 0 && strings.HasPrefix(args[0], "--") && args[0] != "--version" && args[0] != "--local" {
		if args[0] == "--socket" {
			socket = args[1]
		}
		args = args[2:]
	}
	if len(args) == 0 {
		os.Exit(2)
	}
	switch args[0] {
	case "--version":
		fmt.Println("iphone-control 0.3.3")
	case "daemon":
		ln, err := net.Listen("unix", socket)
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		defer ln.Close()
		c := make(chan os.Signal, 1)
		signal.Notify(c, os.Interrupt)
		<-c
	case "mcp":
		if len(args) < 2 || args[1] != "--local" {
			os.Exit(2)
		}
		if _, err := os.Stat(socket); err != nil {
			fmt.Fprintln(os.Stderr, "daemon socket missing")
			os.Exit(1)
		}
		serve()
	default:
		os.Exit(2)
	}
}

func screenshot() string {
	img := image.NewRGBA(image.Rect(0, 0, 393, 852))
	bg := color.RGBA{30, 30, 60, 255}
	if app == "com.apple.mobiletimer" {
		bg = color.RGBA{0, 0, 0, 255}
	}
	for y := 0; y < 852; y++ {
		for x := 0; x < 393; x++ {
			img.Set(x, y, bg)
		}
	}
	var buf bytes.Buffer
	png.Encode(&buf, img)
	return base64.StdEncoding.EncodeToString(buf.Bytes())
}

func elements() []map[string]any {
	if app == "com.apple.mobiletimer" {
		return []map[string]any{{"label": "World Clock", "kind": "Button", "frame": map[string]any{"x": 20, "y": 780, "width": 80, "height": 50}, "hittable": true}}
	}
	return []map[string]any{
		{"label": "Clock", "kind": "Icon", "id": "Clock", "frame": map[string]any{"x": 120, "y": 200, "width": 64, "height": 64}, "hittable": true},
		{"label": "Settings", "kind": "Icon", "frame": map[string]any{"x": 220, "y": 200, "width": 64, "height": 64}, "hittable": true},
	}
}

func text(s string) []map[string]any { return []map[string]any{{"type": "text", "text": s}} }

func call(name string, a map[string]any) (map[string]any, bool) {
	mu.Lock()
	defer mu.Unlock()
	logCall(name, a)
	ok := func(sc map[string]any) (map[string]any, bool) {
		return map[string]any{"content": text("ok"), "structuredContent": sc}, true
	}
	switch name {
	case "iphone_list_devices":
		return ok(map[string]any{"devices": []map[string]any{{"udid": "00008110-001A2B3C4D5E801E", "name": "Test iPhone", "model": "iPhone15,2", "ios_version": "27.0", "controlled": selected != "", "state": "ready"}}})
	case "iphone_select_device":
		selected, _ = a["device"].(string)
		return ok(map[string]any{"selected": selected})
	case "iphone_screenshot":
		return map[string]any{"content": []map[string]any{{"type": "image", "data": screenshot(), "mimeType": "image/png"}},
			"structuredContent": map[string]any{"width": 393, "height": 852, "point_width": 393, "point_height": 852, "coordinate_scale": 1}}, true
	case "iphone_list_elements":
		return ok(map[string]any{"elements": elements(), "incomplete": false})
	case "iphone_tap":
		x, _ := a["x"].(float64)
		y, _ := a["y"].(float64)
		if app == "SpringBoard" && x >= 120 && x <= 184 && y >= 200 && y <= 264 {
			app = "com.apple.mobiletimer"
		}
		return ok(map[string]any{"delivery": "sent"})
	case "iphone_launch_app":
		if a["app"] == "Clock" || a["app"] == "com.apple.mobiletimer" {
			app = "com.apple.mobiletimer"
		}
		return ok(map[string]any{"delivery": "sent"})
	case "iphone_press_button":
		if a["button"] == "home" {
			app = "SpringBoard"
		}
		return ok(map[string]any{"delivery": "sent"})
	case "iphone_wait_for":
		want, _ := a["text"].(string)
		for _, e := range elements() {
			if strings.Contains(strings.ToLower(e["label"].(string)), strings.ToLower(want)) {
				return ok(map[string]any{"element": e})
			}
		}
		return map[string]any{"content": text("timed out waiting for " + want), "isError": true}, true
	case "iphone_long_press", "iphone_swipe", "iphone_type_text", "iphone_open_url", "iphone_tap_element":
		return ok(map[string]any{"delivery": "sent"})
	}
	return nil, false
}

func serve() {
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
			result = map[string]any{"protocolVersion": "2025-06-18", "capabilities": map[string]any{"tools": map[string]any{}}, "serverInfo": map[string]any{"name": "iphone-control", "version": "0.3.3"}}
		case "tools/call":
			var p struct {
				Name      string         `json:"name"`
				Arguments map[string]any `json:"arguments"`
			}
			json.Unmarshal(req.Params, &p)
			if r, ok := call(p.Name, p.Arguments); ok {
				result = r
			} else {
				rpcErr = map[string]any{"code": -32602, "message": "unknown tool " + p.Name}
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
