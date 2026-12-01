package tray

// Tray titles for iPhone/iPad host mode (spec 45.4).
const (
	IOSAddTitle    = "Add iPhone / iPad"
	IOSOnTitle     = "iPhone / iPad host: on"
	IOSSignInTitle = "Sign in with Apple ID…"
	IOSOffTitle    = "Turn off"
)

// IOSMenu is the iPhone/iPad host entry (macOS/Linux); nil in Actions hides
// it. TurnOn, TurnOff and SignIn are called on their own goroutine.
type IOSMenu interface {
	State() IOSState
	TurnOn()
	TurnOff()
	SignIn()
}

// IOSState is what the menu shows.
type IOSState struct {
	On bool
	// Status is the host's one-line state ("Running — iPhone: signing needed …").
	Status string
}
