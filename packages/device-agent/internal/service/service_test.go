package service

import (
	"strings"
	"testing"
)

func TestUnitAndPlistQuoteSpaces(t *testing.T) {
	u := SystemdUnit("/opt/JAgentDesk Agent/agent", "/home/an/.config/jagentdesk-device-agent")
	if !strings.Contains(u, `ExecStart="/opt/JAgentDesk Agent/agent" --home /home/an/.config/jagentdesk-device-agent run`) {
		t.Fatal(u)
	}
	p := LaunchAgentPlist("/Applications/A&B.app/agent", "/Users/an/Library/Application Support/JAgentDesk Device Agent")
	if !strings.Contains(p, "<string>/Applications/A&amp;B.app/agent</string>") || !strings.Contains(p, "<string>Aqua</string>") {
		t.Fatal(p)
	}
	d := DesktopAutostart("/usr/bin/agent", "/home/an/x y")
	if !strings.Contains(d, `Exec=/usr/bin/agent --home "/home/an/x y" run`) {
		t.Fatal(d)
	}
}
