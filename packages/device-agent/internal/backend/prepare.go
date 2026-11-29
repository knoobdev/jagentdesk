package backend

// PrepareState points backends that persist grants (the Wayland portal
// restore token) at the agent's state directory.
func PrepareState(home string) { prepareState(home) }
