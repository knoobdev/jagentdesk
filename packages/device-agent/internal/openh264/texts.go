package openh264

// The words of ADR-0077 §2 and §4. The tray, the CLI and the owner page all use these.
const (
	// MenuTitle is the tray checkbox.
	MenuTitle = "H.264 video (OpenH264)"
	// Attribution is the sentence condition 3 of Cisco's license asks for wherever the owner
	// controls the codec.
	Attribution = "OpenH264 Video Codec provided by Cisco Systems, Inc."
	// LicenseURL is Cisco's binary license.
	LicenseURL = "http://www.openh264.org/BINARY_LICENSE.txt"
	// ConsentQuestion asks before the first download.
	ConsentQuestion = "Download the OpenH264 video codec from Cisco (about 1 MB) for smoother screen sharing?"
	ConsentAccept   = "Download and turn on"
	ConsentDecline  = "Not now"
	RemoveTitle     = "Remove codec"
	LicensesTitle   = "About / Licenses"
	// VerificationFailed is shown when a file does not match the pinned hash; the file is deleted.
	VerificationFailed = "Download failed verification"
)

// Notice is the consent text: the question, Cisco's attribution and where the license is.
func Notice() string {
	return ConsentQuestion + "\n\n" + Attribution + "\nLicense: " + LicenseURL
}

// Licenses is the "About / Licenses" text.
func Licenses() string {
	return "JAgentDesk Device Agent\n\n" + Attribution + "\n" +
		"On Linux the agent can download Cisco's OpenH264 binary when you turn on " + MenuTitle +
		". It is used under the following terms:\n\n" + BinaryLicense
}
