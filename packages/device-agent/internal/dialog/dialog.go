// Package dialog shows the owner's consent dialog with the OS's own UI.
package dialog

import (
	"fmt"
	"strings"

	"jagentdesk/device-agent/internal/agent"
)

var scopeText = map[string]string{
	"screen": "see the screen",
	"input":  "use the mouse and keyboard",
	"shell":  "run commands",
	"files":  "send and receive files",
}

// Text is the dialog body; the same words on every OS.
func Text(req agent.ConsentRequest) (title, body string) {
	who := req.Host
	if req.AgentTitle != "" {
		who = fmt.Sprintf("%s (agent “%s”)", req.Host, req.AgentTitle)
	}
	var wants []string
	for _, s := range req.Scopes {
		if t, ok := scopeText[s]; ok {
			wants = append(wants, t)
		}
	}
	what := "this computer"
	if req.Target != "" {
		what = req.Target
	}
	title = "JAgentDesk: allow remote control?"
	body = fmt.Sprintf("%s wants to control %s: %s.\n\nAllow only if you trust this host. You can stop it any time from the menu-bar/tray icon.",
		who, what, strings.Join(wants, ", "))
	return title, body
}

// Native is the OS dialog.
type Native struct{}
