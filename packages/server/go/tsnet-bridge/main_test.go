package main

import (
	"encoding/json"
	"fmt"
	"net"
	"net/netip"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"tailscale.com/ipn/ipnstate"
	"tailscale.com/tailcfg"
)

func TestStalledWhoIsDoesNotBlockNextPeer(t *testing.T) {
	underlying, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	stalled := make(chan struct{})
	release := make(chan struct{})
	defer close(release)
	var lookups atomic.Int32
	listener := newPeerListener(underlying, func(conn net.Conn) (string, error) {
		if lookups.Add(1) == 1 {
			close(stalled)
			<-release
			return "", fmt.Errorf("not_a_tailnet_peer LoginName=\"\"")
		}
		return "second-peer", nil
	})
	defer listener.Close()
	peer1, err := net.Dial("tcp", underlying.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	defer peer1.Close()
	<-stalled
	peer2, err := net.Dial("tcp", underlying.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	defer peer2.Close()
	accepted := make(chan net.Conn, 1)
	go func() { conn, _ := listener.Accept(); accepted <- conn }()
	select {
	case conn := <-accepted:
		if conn == nil {
			t.Fatal("listener closed")
		}
		defer conn.Close()
		if conn.(*peerConn).nodeID != "second-peer" {
			t.Fatal("unverified peer returned")
		}
	case <-time.After(time.Second):
		t.Fatal("stalled WhoIs delayed second peer")
	}
	// No HTTP/application reader has consumed anything from the rejected connection.
	if err := peer1.SetReadDeadline(time.Now().Add(20 * time.Millisecond)); err != nil {
		t.Fatal(err)
	}
	if n, err := peer1.Read(make([]byte, 1)); n != 0 || err == nil {
		t.Fatal("unexpected application response")
	}
}

func TestBuildStateReportCarriesSettingsFieldsWithoutAuthURL(t *testing.T) {
	status := &ipnstate.Status{
		BackendState: "Running",
		AuthURL:      "https://login.tailscale.com/a/secret",
		Version:      "1.106.1",
		TailscaleIPs: []netip.Addr{netip.MustParseAddr("100.64.0.7")},
		Self: &ipnstate.PeerStatus{
			ID:       tailcfg.StableNodeID("nStable123"),
			HostName: "workstation",
			DNSName:  "workstation.example-tailnet.ts.net.",
			UserID:   tailcfg.UserID(42),
		},
		User: map[tailcfg.UserID]tailcfg.UserProfile{42: {LoginName: "owner@example.test"}},
		CurrentTailnet: &ipnstate.TailnetStatus{
			Name:            "owner@example.test",
			MagicDNSEnabled: true,
		},
	}
	encoded, err := json.Marshal(buildStateReport(status))
	if err != nil {
		t.Fatal(err)
	}
	got := string(encoded)
	want := `{"backendState":"Running","nodeName":"workstation","stableId":"nStable123","dnsName":"workstation.example-tailnet.ts.net","tailscaleIps":["100.64.0.7"],"tailnetName":"owner@example.test","magicDnsEnabled":true,"loginName":"owner@example.test","version":"1.106.1"}`
	if got != want {
		t.Fatalf("report = %s\nwant %s", got, want)
	}
	if strings.Contains(got, "login.tailscale.com") {
		t.Fatal("state report must never carry the auth URL")
	}
}

func TestBuildStateReportBeforeLogin(t *testing.T) {
	encoded, _ := json.Marshal(buildStateReport(&ipnstate.Status{BackendState: "NeedsLogin"}))
	if string(encoded) != `{"backendState":"NeedsLogin"}` {
		t.Fatalf("report = %s", encoded)
	}
}
