// Package openh264 downloads Cisco's OpenH264 binary on a Linux device when the owner turns
// H.264 on (ADR-0077), keeps the owner's choice, and holds the texts Cisco's license asks for.
// Cisco's patent license covers only Cisco's own binary, downloaded separately to the person's
// machine and under their control, so the agent never ships it, never fetches it before the owner
// says yes, and never fetches it from anywhere but ciscobinary.openh264.org.
//
// Everything here is OS-independent and unit-tested on every OS; the agent wires it up on Linux
// only (Windows, macOS and Android use the OS encoder).
package openh264

import "runtime"

// Build is one pinned Cisco binary.
type Build struct {
	Version string
	// Arch is Cisco's name: linux64 or linux-arm64.
	Arch string
	// URL is Cisco's .so.bz2. Cisco serves it over plain HTTP; the pinned hashes are what make it
	// safe to load.
	URL string
	// SHA256 is the hash of the decompressed .so. Cisco publishes a checksum (MD5, in
	// <file>.signed.md5.txt) for the .so, not for the .bz2, so this is the pin that matters; it is
	// checked after every download and before every load.
	SHA256 string
	// BZ2SHA256 and BZ2Size pin the download itself, so a wrong file is refused before it is
	// decompressed.
	BZ2SHA256 string
	BZ2Size   int64
	// Size of the .so.
	Size int64
	// Soname is what the library calls itself; File is the name it is stored under.
	Soname string
	File   string
}

// Pinned is the table. Change it only with a JAgentDesk release (ADR-0077 §5), after checking the
// new release's codec_api.h/codec_app_def.h against internal/video/openh264_abi.go: 2.6.0 and
// 2.7.0 add rPsnr to SLayerBSInfo and three bools to SSourcePicture, which the agent's layouts do
// not have, so 2.5.1 (same ABI as 2.5.0, with the decoder heap overflow fix) is the newest one
// that fits. Hashes computed from Cisco's files on 2026-12-01; the .so MD5s match Cisco's
// .signed.md5.txt (linux64 bdd6e8a20ca745aadbd31c3d571f8a7f, linux-arm64
// 135e081281ba41bcd1fb621270149005).
var Pinned = []Build{
	{
		Version: "2.5.1", Arch: "linux64",
		URL:       "http://ciscobinary.openh264.org/libopenh264-2.5.1-linux64.7.so.bz2",
		SHA256:    "d828a944d4d2bb64195ada89cf2cde9bc41733b1547d0788ef49fb8cb231b76f",
		BZ2SHA256: "82e436db8606433e3f823c7fff3269c43b3ba3f12510a851ef7b156b80ad1b11",
		BZ2Size:   619625, Size: 1684440,
		Soname: "libopenh264.so.7", File: "libopenh264-2.5.1-linux64.7.so",
	},
	{
		Version: "2.5.1", Arch: "linux-arm64",
		URL:       "http://ciscobinary.openh264.org/libopenh264-2.5.1-linux-arm64.7.so.bz2",
		SHA256:    "aab3312e2e7e49a8e24793bf1b9e752e658edd98a7542ae8e9d16fbede0c7327",
		BZ2SHA256: "5398b2234103b0e40cdc2d34af08eed4e62f1dc2b61e2089109076cb6b7c7d66",
		BZ2Size:   619076, Size: 1480936,
		Soname: "libopenh264.so.7", File: "libopenh264-2.5.1-linux-arm64.7.so",
	},
}

// Host is the only place the agent downloads from.
const Host = "ciscobinary.openh264.org"

// For picks the build for an OS and Go architecture. Only Linux on amd64/arm64 has one.
func For(goos, goarch string) (Build, bool) {
	if goos != "linux" {
		return Build{}, false
	}
	arch := map[string]string{"amd64": "linux64", "arm64": "linux-arm64"}[goarch]
	for _, b := range Pinned {
		if b.Arch == arch {
			return b, true
		}
	}
	return Build{}, false
}

// Current is the build for this machine.
func Current() (Build, bool) { return For(runtime.GOOS, runtime.GOARCH) }
