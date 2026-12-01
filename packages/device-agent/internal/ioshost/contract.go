package ioshost

import (
	"context"
	"fmt"
	"sort"
	"strings"
	"time"

	"jagentdesk/device-agent/internal/mcpclient"
)

// usedTools are the iphone-control MCP tools the host calls and the argument
// names it sends (phone.go and Host.call). Checked against tools/list on every
// connect, so a sidecar that renamed a tool or argument fails loudly instead
// of every command failing later.
var usedTools = map[string][]string{
	"iphone_select_device": {"device"},
	"iphone_screenshot":    {"x", "y", "width", "height"},
	"iphone_list_elements": {"filter", "limit"},
	"iphone_tap":           {"x", "y", "count"},
	"iphone_long_press":    {"x", "y", "seconds"},
	"iphone_swipe":         {"from_x", "from_y", "to_x", "to_y", "seconds"},
	"iphone_type_text":     {"text", "submit"},
	"iphone_press_button":  {"button"},
	"iphone_launch_app":    {"app"},
	"iphone_open_url":      {"url"},
	"iphone_wait_for":      {"text", "timeout"},
}

func checkTools(ctx context.Context, mcp *mcpclient.Client) error {
	cctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	tools, err := mcp.ListTools(cctx)
	if err != nil {
		return fmt.Errorf("iphone-control tools/list: %w", err)
	}
	return checkToolList(tools)
}

// checkToolList reports every tool or argument the host uses that the
// sidecar does not offer.
func checkToolList(tools []mcpclient.Tool) error {
	byName := map[string]mcpclient.Tool{}
	for _, t := range tools {
		byName[t.Name] = t
	}
	var problems []string
	for name, args := range usedTools {
		t, ok := byName[name]
		if !ok {
			problems = append(problems, name+" is missing")
			continue
		}
		for _, a := range args {
			if _, ok := t.InputSchema.Properties[a]; !ok {
				problems = append(problems, name+" has no "+a)
			}
		}
	}
	if len(problems) == 0 {
		return nil
	}
	sort.Strings(problems)
	return fmt.Errorf("this iphone-control does not match the agent (expected %s): %s", PinnedVersion, strings.Join(problems, "; "))
}
