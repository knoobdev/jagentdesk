// Command tsnet-bridge exposes the daemon's /ws endpoint on a Tailscale
// tailnet. It is a raw TCP forwarder: the tailnet listener accepts TCP
// connections (clients dial ws://<dnsName>:<tailnetPort>/ws) and pipes bytes
// to the Node-side local ingress on 127.0.0.1:<localPort>, which performs the
// HTTP upgrade and WebSocket framing. The bridge terminates nothing at the
// WebSocket level.
//
// The Node side waits for the single stdout handshake line before advertising
// the tailnet address:
//
//	TSNET_READY <dnsName>
//
// Before TSNET_READY, the bridge prints exactly one line describing the
// loopback SOCKS5 proxy of the tsnet node (spec 33.2 / ADR-0044):
//
//	TSNET_SOCKS5 <addr> <proxyCred>
//
// The SOCKS5 user is "tsnet" and proxyCred is the per-run password; localAPICred
// is never printed. A Loopback failure must not kill inbound serving, so it
// prints `TSNET_SOCKS5_ERROR <message>` and continues.
//
// Startup failures print TSNET_ERROR <message> and exit non-zero.
//
// From the moment the node starts, every change of its backend state prints
//
//	TSNET_STATE <json>
//
// with the fields of stateReport (spec 07.8.4); the auth URL is never part of it.
// The bridge reads commands from stdin, one per line:
//
//	LOGOUT   log the node out of the tailnet, print TSNET_LOGGED_OUT (or
//	         TSNET_LOGOUT_ERROR <message>) and exit. The caller deletes the state dir.
package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"os/signal"
	"strings"
	"sync"
	"syscall"
	"time"

	"tailscale.com/client/local"
	"tailscale.com/ipn"
	"tailscale.com/ipn/ipnstate"
	"tailscale.com/tsnet"
	"tailscale.com/version"
)

func main() {
	showVersion := flag.Bool("version", false, "print embedded Tailscale versions and exit")
	tailnetPort := flag.Int("tailnet-port", 0, "tailnet port clients dial (required)")
	localPort := flag.Int("local-port", 0, "loopback port of the Node /ws ingress (required)")
	hostname := flag.String("hostname", "", "tsnet hostname (default: os.Hostname())")
	useTLS := flag.Bool("tls", false, "use ListenTLS so clients can dial wss")
	stateDir := flag.String("state-dir", "", "tsnet state directory (default: TS_STATE_DIR)")
	flag.Parse()

	if *showVersion {
		fmt.Printf("tailscale long=%s short=%s\n", version.Long(), version.Short())
		return
	}

	if *tailnetPort <= 0 || *localPort <= 0 {
		fail("--tailnet-port and --local-port must be positive integers")
	}

	name := *hostname
	if name == "" {
		name, _ = os.Hostname()
	}

	dir := *stateDir
	if dir == "" {
		dir = os.Getenv("TS_STATE_DIR")
	}

	emitLoginURL := func(message string) {
		if index := strings.Index(message, "https://login.tailscale.com/"); index >= 0 {
			url := strings.Fields(message[index:])[0]
			fmt.Printf("TSNET_LOGIN_URL %s\n", url)
		}
	}
	logf := func(format string, args ...any) {
		message := fmt.Sprintf(format, args...)
		emitLoginURL(message)
		log.Print(message)
	}
	if os.Getenv("TS_LOG") == "off" {
		logf = func(format string, args ...any) {
			emitLoginURL(fmt.Sprintf(format, args...))
		}
	}

	srv := &tsnet.Server{
		Hostname: name,
		AuthKey:  os.Getenv("TS_AUTHKEY"),
		Dir:      dir,
		Logf:     logf,
		UserLogf: func(format string, args ...any) {
			message := fmt.Sprintf(format, args...)
			emitLoginURL(message)
		},
		Ephemeral: false,
	}

	// Report state from the start so the daemon sees NeedsLogin, Starting and
	// NeedsMachineAuth, not only the final TSNET_READY. A failed Start surfaces
	// through srv.Up below with its usual TSNET_ERROR.
	if err := srv.Start(); err == nil {
		if stateClient, err := srv.LocalClient(); err == nil {
			go reportState(stateClient)
			go readCommands(srv, stateClient)
		}
	}

	// Interactive browser authentication can take longer than a minute. Keep
	// the bridge alive while the user completes login; once authenticated,
	// srv.Up returns and the tailnet listener becomes ready.
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Minute)
	defer cancel()
	if _, err := srv.Up(ctx); err != nil {
		fail(fmt.Sprintf("tsnet up: %v", err))
	}

	// Loopback SOCKS5 (spec 33.2): the daemon reaches tailnet targets through this
	// proxy. A failure only removes the outbound path; inbound serving continues.
	socksAddr, proxyCred, _, loopbackErr := srv.Loopback()
	if loopbackErr != nil {
		fmt.Printf("TSNET_SOCKS5_ERROR %s\n", singleLine(loopbackErr.Error()))
	} else {
		fmt.Printf("TSNET_SOCKS5 %s %s\n", socksAddr, proxyCred)
	}

	addr := fmt.Sprintf(":%d", *tailnetPort)
	ln, err := listen(srv, *useTLS, addr)
	if err != nil {
		fail(fmt.Sprintf("listen on tailnet: %v", err))
	}
	defer ln.Close()

	lc, err := srv.LocalClient()
	if err != nil {
		fail(fmt.Sprintf("tailnet local client: %v", err))
	}
	statusCtx, statusCancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer statusCancel()
	status, err := lc.Status(statusCtx)
	if err != nil {
		fail(fmt.Sprintf("tailnet status: %v", err))
	}
	dnsName := strings.TrimSuffix(status.Self.DNSName, ".")
	if dnsName == "" {
		dnsName = name
	}

	fmt.Printf("TSNET_READY %s\n", dnsName)

	sigCh := make(chan os.Signal, 1)
	signal.Notify(sigCh, os.Interrupt, syscall.SIGTERM)
	go func() {
		<-sigCh
		ln.Close()
		srv.Close()
		os.Exit(0)
	}()

	target, _ := url.Parse(fmt.Sprintf("http://127.0.0.1:%d", *localPort))
	proxy := httputil.NewSingleHostReverseProxy(target)
	director := proxy.Director
	proxy.Director = func(request *http.Request) {
		director(request)
		request.Header.Set("X-JAgentDesk-Bridge", os.Getenv("JAGENTDESK_TSNET_INGRESS_TOKEN"))
		request.Header.Set("X-JAgentDesk-Node", request.Context().Value(nodeContextKey{}).(string))
	}
	verified := newPeerListener(ln, func(conn net.Conn) (string, error) {
		lookupCtx, lookupCancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer lookupCancel()
		who, err := lc.WhoIs(lookupCtx, conn.RemoteAddr().String())

		login := ""
		if who != nil && who.UserProfile != nil {
			login = who.UserProfile.LoginName
		}
		encoded, _ := json.Marshal(login)
		if err != nil || who == nil || who.Node == nil || who.Node.StableID == "" {
			return "", fmt.Errorf("not_a_tailnet_peer LoginName=%s", encoded)
		}
		if who.Node.Sharer != 0 || who.Node.User != status.Self.UserID {
			return "", fmt.Errorf("wrong_tailnet_account LoginName=%s: tags on only one side can cause an account mismatch", encoded)
		}
		return string(who.Node.StableID), nil
	})
	defer verified.Close()
	httpServer := &http.Server{Handler: proxy, ReadHeaderTimeout: 15 * time.Second,
		ConnContext: func(ctx context.Context, conn net.Conn) context.Context {
			return context.WithValue(ctx, nodeContextKey{}, conn.(*peerConn).nodeID)
		},
	}
	if err := httpServer.Serve(verified); err != nil && !errors.Is(err, net.ErrClosed) && !errors.Is(err, http.ErrServerClosed) {
		log.Printf("tailnet serve: %v", err)
	}

}

// singleLine flattens an error message onto one stdout line.
func singleLine(message string) string {
	return strings.Join(strings.Fields(message), " ")
}

func listen(srv *tsnet.Server, useTLS bool, addr string) (net.Listener, error) {
	if useTLS {
		return srv.ListenTLS("tcp", addr)
	}
	return srv.Listen("tcp", addr)
}

// WhoIs runs before the HTTP server reads application bytes.
type nodeContextKey struct{}
type peerConn struct {
	net.Conn
	nodeID string
}
type peerListener struct {
	net.Listener
	ready     chan net.Conn
	failed    chan error
	done      chan struct{}
	closeOnce sync.Once
}

func newPeerListener(underlying net.Listener, verify func(net.Conn) (string, error)) *peerListener {
	listener := &peerListener{Listener: underlying, ready: make(chan net.Conn), failed: make(chan error, 1), done: make(chan struct{})}
	go func() {
		for {
			conn, err := underlying.Accept()
			if err != nil {
				listener.failed <- err
				return
			}
			// A slow WhoIs must never hold the next peer in the accept queue. No application
			// reader owns this connection until verification hands it to Accept.
			go func() {
				nodeID, err := verify(conn)
				if err != nil || nodeID == "" {
					conn.Close()
					log.Printf("tailnet connection rejected: %v", err)
					return
				}
				select {
				case listener.ready <- &peerConn{Conn: conn, nodeID: nodeID}:
				case <-listener.done:
					conn.Close()
				}
			}()
		}
	}()
	return listener
}

func (listener *peerListener) Accept() (net.Conn, error) {
	select {
	case conn := <-listener.ready:
		return conn, nil
	case err := <-listener.failed:
		return nil, err
	case <-listener.done:
		return nil, net.ErrClosed
	}
}

func (listener *peerListener) Close() error {
	var err error
	listener.closeOnce.Do(func() { close(listener.done); err = listener.Listener.Close() })
	return err
}

func fail(message string) {
	fmt.Printf("TSNET_ERROR %s\n", message)
	os.Exit(1)
}

// stateReport is the TSNET_STATE payload: the parts of ipnstate.Status that
// Settings -> Host -> Tailscale shows (spec 07.8.4). Never the auth URL.
type stateReport struct {
	BackendState    string   `json:"backendState"`
	NodeName        string   `json:"nodeName,omitempty"`
	StableID        string   `json:"stableId,omitempty"`
	DNSName         string   `json:"dnsName,omitempty"`
	TailscaleIPs    []string `json:"tailscaleIps,omitempty"`
	TailnetName     string   `json:"tailnetName,omitempty"`
	MagicDNSEnabled *bool    `json:"magicDnsEnabled,omitempty"`
	LoginName       string   `json:"loginName,omitempty"`
	Version         string   `json:"version,omitempty"`
}

func buildStateReport(status *ipnstate.Status) stateReport {
	report := stateReport{BackendState: status.BackendState, Version: status.Version}
	if status.Self != nil {
		report.NodeName = status.Self.HostName
		report.StableID = string(status.Self.ID)
		report.DNSName = strings.TrimSuffix(status.Self.DNSName, ".")
		if user, ok := status.User[status.Self.UserID]; ok {
			report.LoginName = user.LoginName
		}
	}
	for _, ip := range status.TailscaleIPs {
		report.TailscaleIPs = append(report.TailscaleIPs, ip.String())
	}
	if status.CurrentTailnet != nil {
		report.TailnetName = status.CurrentTailnet.Name
		enabled := status.CurrentTailnet.MagicDNSEnabled
		report.MagicDNSEnabled = &enabled
	}
	return report
}

// stateLineMu keeps TSNET_STATE lines whole when two goroutines report at once.
var stateLineMu sync.Mutex

// reportState prints TSNET_STATE on every IPN bus notification and every 5 s
// (07.8.4: events first, a 5 s poll as the safety net), only when it changed.
func reportState(lc *local.Client) {
	kick := make(chan struct{}, 1)
	go func() {
		watcher, err := lc.WatchIPNBus(context.Background(), ipn.NotifyInitialState)
		if err != nil {
			return
		}
		defer watcher.Close()
		for {
			if _, err := watcher.Next(); err != nil {
				return
			}
			select {
			case kick <- struct{}{}:
			default:
			}
		}
	}()
	ticker := time.NewTicker(5 * time.Second)
	defer ticker.Stop()
	var last []byte
	for {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		status, err := lc.StatusWithoutPeers(ctx)
		cancel()
		if err == nil {
			encoded, _ := json.Marshal(buildStateReport(status))
			if !bytes.Equal(encoded, last) {
				last = encoded
				stateLineMu.Lock()
				fmt.Printf("TSNET_STATE %s\n", encoded)
				stateLineMu.Unlock()
			}
		}
		select {
		case <-kick:
		case <-ticker.C:
		}
	}
}

// readCommands handles the daemon's stdin commands until stdin closes.
func readCommands(srv *tsnet.Server, lc *local.Client) {
	scanner := bufio.NewScanner(os.Stdin)
	for scanner.Scan() {
		switch strings.TrimSpace(scanner.Text()) {
		case "LOGOUT":
			ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
			err := lc.Logout(ctx)
			cancel()
			if err != nil {
				fmt.Printf("TSNET_LOGOUT_ERROR %s\n", singleLine(err.Error()))
			} else {
				fmt.Println("TSNET_LOGGED_OUT")
			}
			srv.Close()
			os.Exit(0)
		}
	}
}
