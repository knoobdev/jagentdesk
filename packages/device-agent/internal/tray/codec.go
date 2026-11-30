package tray

// CodecMenu is the Linux OpenH264 switch in the menu (ADR-0077 §2, §4); nil in Actions hides it.
// Toggle, Remove and Licenses are called on their own goroutine and may show dialogs.
type CodecMenu interface {
	State() CodecState
	Toggle()
	Remove()
	Licenses()
}

// CodecState is what the menu shows.
type CodecState struct {
	// Title is the checkbox ("H.264 video (OpenH264)", with the download's progress).
	Title   string
	Checked bool
	// Attribution is always shown under the checkbox (condition 3 of Cisco's license).
	Attribution string
	// Problem is the last failure ("Download failed verification"), "" for none.
	Problem   string
	CanRemove bool
	Busy      bool
	// RemoveTitle and LicensesTitle label the two other items.
	RemoveTitle   string
	LicensesTitle string
}
