// Command sign-checksums signs a release checksums file with the update key
// (Ed25519 seed, base64, from DEVICE_AGENT_UPDATE_SIGNING_KEY) and prints the
// public key so CI can check it matches the one baked into the builds.
package main

import (
	"crypto/ed25519"
	"encoding/base64"
	"fmt"
	"os"
	"strings"
)

func main() {
	if len(os.Args) != 2 {
		fmt.Fprintln(os.Stderr, "usage: sign-checksums <checksums.txt>  (key in DEVICE_AGENT_UPDATE_SIGNING_KEY)")
		os.Exit(2)
	}
	seed, err := base64.StdEncoding.DecodeString(strings.TrimSpace(os.Getenv("DEVICE_AGENT_UPDATE_SIGNING_KEY")))
	if err != nil || len(seed) != ed25519.SeedSize {
		fmt.Fprintln(os.Stderr, "DEVICE_AGENT_UPDATE_SIGNING_KEY must be a base64 32-byte Ed25519 seed")
		os.Exit(1)
	}
	key := ed25519.NewKeyFromSeed(seed)
	msg, err := os.ReadFile(os.Args[1])
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	if err := os.WriteFile(os.Args[1]+".sig", ed25519.Sign(key, msg), 0o644); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	fmt.Println(base64.StdEncoding.EncodeToString(key.Public().(ed25519.PublicKey)))
}
