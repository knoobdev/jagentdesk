package ioshost

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"image"
	"image/jpeg"
	_ "image/png"
	"strings"

	"jagentdesk/device-agent/internal/agent"
	"jagentdesk/device-agent/internal/control"
	"jagentdesk/device-agent/internal/wire"
)

// phone runs device.* commands for one iPhone. Wire coordinates for a child
// are iOS points (the child's screen.width × height), which is what
// iphone-control's tap/swipe tools take.
type phone struct {
	h    *Host
	udid string
	id   string
}

func toolErr(err error) *wire.Error {
	if err == nil {
		return nil
	}
	msg := err.Error()
	low := strings.ToLower(msg)
	switch {
	case strings.Contains(low, "passcode") || strings.Contains(low, "unlock") || strings.Contains(low, "locked"):
		return wire.Errorf(wire.ErrScreenUnavailable, "Passcode needed after reboot: %s", msg)
	case strings.Contains(low, "not found") || strings.Contains(low, "no element"):
		return wire.Errorf(wire.ErrNotFound, "%s", msg)
	case strings.Contains(low, "context deadline"):
		return wire.Errorf(wire.ErrTimeout, "%s", msg)
	case strings.Contains(low, "context canceled"):
		return wire.Errorf(wire.ErrCancelled, "%s", msg)
	}
	return wire.Errorf(wire.ErrInternal, "%s", msg)
}

func (p *phone) Handle(ctx context.Context, typ string, raw json.RawMessage, sink agent.Sink) (map[string]any, *wire.Error) {
	var env wire.Envelope
	_ = json.Unmarshal(raw, &env)
	switch typ {
	case "device.screenshot.request":
		var q struct {
			MaxEdge int        `json:"maxEdge"`
			Region  *wire.Rect `json:"region"`
			Quality int        `json:"quality"`
		}
		_ = json.Unmarshal(raw, &q)
		args := map[string]any{}
		if q.Region != nil {
			args = map[string]any{"x": q.Region.X, "y": q.Region.Y, "width": q.Region.Width, "height": q.Region.Height}
		}
		r, err := p.h.call(ctx, p.udid, "iphone_screenshot", args)
		if err != nil {
			return nil, toolErr(err)
		}
		var img image.Image
		for _, c := range r.Content {
			if c.Type == "image" {
				b, err := base64.StdEncoding.DecodeString(c.Data)
				if err == nil {
					img, _, err = image.Decode(bytes.NewReader(b))
				}
				if err != nil {
					return nil, wire.Errorf(wire.ErrInternal, "screenshot image: %v", err)
				}
			}
		}
		if img == nil {
			return nil, wire.Errorf(wire.ErrScreenUnavailable, "iphone-control returned no image")
		}
		meta := structured(r)
		pw, _ := num(meta, "point_width")
		ph, _ := num(meta, "point_height")
		if pw == 0 || ph == 0 {
			b := img.Bounds()
			scale, ok := num(meta, "coordinate_scale")
			if !ok || scale == 0 {
				scale = 1
			}
			pw, ph = float64(b.Dx())/scale, float64(b.Dy())/scale
		}
		sx, sy := 0.0, 0.0
		if q.Region != nil {
			sx, sy = q.Region.X, q.Region.Y
		}
		p.rememberScreen(int(pw), int(ph), meta)
		maxEdge := q.MaxEdge
		if maxEdge <= 0 || maxEdge > wire.ScreenshotMaxEdge {
			maxEdge = wire.ScreenshotMaxEdge
		}
		scaled, _ := control.Downscale(img, maxEdge)
		var buf bytes.Buffer
		quality := q.Quality
		if quality <= 0 {
			quality = 70
		}
		if err := jpeg.Encode(&buf, scaled, &jpeg.Options{Quality: quality}); err != nil {
			return nil, wire.Errorf(wire.ErrInternal, "%v", err)
		}
		b := scaled.Bounds()
		header := map[string]any{"type": "device.screenshot.response", "payload": map[string]any{
			"requestId": env.RequestID, "error": nil, "mime": "image/jpeg", "width": b.Dx(), "height": b.Dy(),
			"sourceWidth": int(pw), "sourceHeight": int(ph), "sourceX": int(sx), "sourceY": int(sy)}}
		if err := sink.SendBinary(header, buf.Bytes()); err != nil {
			return nil, wire.Errorf(wire.ErrInternal, "%v", err)
		}
		return map[string]any{agent.BinarySent: true}, nil

	case "device.input.request":
		var q struct {
			Action wire.InputAction `json:"action"`
		}
		if err := json.Unmarshal(raw, &q); err != nil {
			return nil, wire.Errorf(wire.ErrBadRequest, "%v", err)
		}
		a := q.Action
		var tool string
		args := map[string]any{}
		switch a.Kind {
		case "tap", "click":
			count := min(10, max(1, a.Count)) // iphone_tap: count 1–10
			tool, args = "iphone_tap", map[string]any{"x": a.X, "y": a.Y, "count": count}
		case "long_press":
			tool, args = "iphone_long_press", map[string]any{"x": a.X, "y": a.Y, "seconds": float64(max(100, a.DurationMs)) / 1000}
		case "swipe", "drag":
			if a.From == nil || a.To == nil {
				return nil, wire.Errorf(wire.ErrBadRequest, "swipe needs from and to")
			}
			tool, args = "iphone_swipe", map[string]any{"from_x": a.From.X, "from_y": a.From.Y, "to_x": a.To.X, "to_y": a.To.Y, "seconds": float64(max(50, a.DurationMs)) / 1000}
		case "type":
			tool, args = "iphone_type_text", map[string]any{"text": a.Text}
		case "key":
			// iOS has no keyboard chords; enter submits the focused field.
			if len(a.Keys) == 1 && (strings.EqualFold(a.Keys[0], "enter") || strings.EqualFold(a.Keys[0], "return")) {
				tool, args = "iphone_type_text", map[string]any{"text": "", "submit": true}
				break
			}
			return nil, wire.Errorf(wire.ErrNotSupported, "only enter is supported on iPhone; use type or button")
		case "scroll":
			// Map wheel notches to a swipe from the point.
			dy := a.DY * 120
			dx := a.DX * 120
			tool, args = "iphone_swipe", map[string]any{"from_x": a.X, "from_y": a.Y, "to_x": a.X - dx, "to_y": a.Y - dy, "seconds": 0.3}
		default:
			return nil, wire.Errorf(wire.ErrNotSupported, "%s is not supported on iPhone", a.Kind)
		}
		_, err := p.h.call(ctx, p.udid, tool, args)
		return nil, toolErr(err)

	case "device.ui_tree.request":
		var q struct {
			Filter   string `json:"filter"`
			MaxNodes int    `json:"maxNodes"`
		}
		_ = json.Unmarshal(raw, &q)
		if q.MaxNodes <= 0 {
			q.MaxNodes = 500
		}
		r, err := p.h.call(ctx, p.udid, "iphone_list_elements", map[string]any{"filter": q.Filter, "limit": q.MaxNodes})
		if err != nil {
			return nil, toolErr(err)
		}
		nodes := elementsToNodes(structured(r), q.MaxNodes)
		meta := structured(r)
		truncated := false
		if inc, ok := meta["incomplete"].(bool); ok {
			truncated = inc
		}
		return map[string]any{"nodes": nodes, "truncated": truncated || len(nodes) >= q.MaxNodes}, nil

	case "device.open.request":
		var q struct {
			App string `json:"app"`
			URL string `json:"url"`
		}
		_ = json.Unmarshal(raw, &q)
		var err error
		switch {
		case q.URL != "":
			_, err = p.h.call(ctx, p.udid, "iphone_open_url", map[string]any{"url": q.URL})
		case q.App != "":
			_, err = p.h.call(ctx, p.udid, "iphone_launch_app", map[string]any{"app": q.App})
		default:
			return nil, wire.Errorf(wire.ErrBadRequest, "app or url is required")
		}
		return nil, toolErr(err)

	case "device.button.request":
		var q struct {
			Button string `json:"button"`
		}
		_ = json.Unmarshal(raw, &q)
		switch q.Button {
		case "home", "lock", "volume_up", "volume_down":
		case "power":
			q.Button = "lock"
		default:
			return nil, wire.Errorf(wire.ErrNotSupported, "iPhone has no %s button", q.Button)
		}
		_, err := p.h.call(ctx, p.udid, "iphone_press_button", map[string]any{"button": q.Button})
		return nil, toolErr(err)

	case "device.wait_for.request":
		var q struct {
			Text      string `json:"text"`
			TimeoutMs int    `json:"timeoutMs"`
		}
		_ = json.Unmarshal(raw, &q)
		secs := min(30, max(1, q.TimeoutMs/1000))
		r, err := p.h.call(ctx, p.udid, "iphone_wait_for", map[string]any{"text": q.Text, "timeout": secs})
		if err != nil {
			low := strings.ToLower(err.Error())
			if strings.Contains(low, "timeout") || strings.Contains(low, "timed out") || strings.Contains(low, "not found") {
				return map[string]any{"found": false}, nil
			}
			return nil, toolErr(err)
		}
		res := map[string]any{"found": true}
		if nodes := elementsToNodes(structured(r), 1); len(nodes) == 1 {
			res["node"] = nodes[0]
		}
		return res, nil
	}
	return nil, wire.Errorf(wire.ErrNotSupported, "%s is not supported on iPhone", typ)
}

func (p *phone) rememberScreen(w, hgt int, meta map[string]any) {
	if w <= 0 || hgt <= 0 {
		return
	}
	p.h.mu.Lock()
	defer p.h.mu.Unlock()
	if c := p.h.children[p.id]; c != nil {
		s := &wire.Screen{Width: w, Height: hgt}
		if sc, ok := num(meta, "coordinate_scale"); ok {
			s.Scale = sc
		}
		c.info.Screen = s
	}
}

// elementsToNodes maps iphone_list_elements output to flat UI nodes.
func elementsToNodes(m map[string]any, maxNodes int) []wire.UINode {
	els := list(m, "elements", "items", "nodes")
	if len(els) == 0 {
		if e, ok := m["element"].(map[string]any); ok {
			els = []map[string]any{e}
		}
	}
	out := make([]wire.UINode, 0, len(els))
	for i, e := range els {
		if i >= maxNodes {
			break
		}
		n := wire.UINode{ID: fmt.Sprintf("e%d", i), Depth: 0,
			Role:  clip(str(e, "kind", "type", "role"), 64),
			Label: clip(str(e, "label", "name", "text", "title"), 2000),
			Value: clip(str(e, "value"), 2000)}
		if id := str(e, "id", "identifier"); id != "" {
			n.ID = clip(id, 128)
		}
		frame, _ := e["frame"].(map[string]any)
		if frame == nil {
			frame = e
		}
		x, _ := num(frame, "x")
		y, _ := num(frame, "y")
		w, _ := num(frame, "width", "w")
		hgt, _ := num(frame, "height", "h")
		n.Bounds = wire.Rect{X: x, Y: y, Width: max(0, w), Height: max(0, hgt)}
		if en, ok := e["enabled"].(bool); ok {
			n.Enabled = &en
		}
		if hittable, ok := e["hittable"].(bool); ok {
			n.Clickable = &hittable
		}
		out = append(out, n)
	}
	return out
}
