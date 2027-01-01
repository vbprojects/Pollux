package main

import (
	"bytes"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"time"
	"unsafe"

	"golang.org/x/crypto/ssh"
	"golang.org/x/sys/windows"
	"relay/internal/funnel"
	"relay/internal/winauth"
)

// DPAPI binds the host key to the Windows account that ran setup.
func protect(b []byte, encrypt bool) ([]byte, error) {
	if len(b) == 0 {
		return nil, errors.New("empty host identity")
	}
	in := windows.DataBlob{Size: uint32(len(b)), Data: &b[0]}
	var out windows.DataBlob
	var err error
	if encrypt {
		err = windows.CryptProtectData(&in, nil, nil, 0, nil, windows.CRYPTPROTECT_UI_FORBIDDEN, &out)
	} else {
		err = windows.CryptUnprotectData(&in, nil, nil, 0, nil, windows.CRYPTPROTECT_UI_FORBIDDEN, &out)
	}
	if err != nil {
		return nil, err
	}
	defer windows.LocalFree(windows.Handle(unsafe.Pointer(out.Data)))
	return bytes.Clone(unsafe.Slice(out.Data, out.Size)), nil
}

func identity(dir string, install bool) (ssh.Signer, error) {
	file := filepath.Join(dir, "host.dpapi")
	blob, err := os.ReadFile(file)
	if install && os.IsNotExist(err) {
		seed := make([]byte, ed25519.SeedSize)
		rand.Read(seed)
		blob, err = protect(seed, true)
		if err != nil {
			return nil, err
		}
		f, e := os.OpenFile(file, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
		if e != nil {
			return nil, e
		}
		_, err = f.Write(blob)
		if e = f.Close(); e != nil {
			return nil, e
		}
	}
	if err != nil {
		return nil, err
	}
	seed, err := protect(blob, false)
	if err != nil || len(seed) != ed25519.SeedSize {
		return nil, errors.New("cannot open this user's host identity")
	}
	return ssh.NewSignerFromKey(ed25519.NewKeyFromSeed(seed))
}

func funnelSettings(args []string) error {
	root := os.Getenv("LOCALAPPDATA")
	if !filepath.IsAbs(root) {
		return errors.New("missing LOCALAPPDATA")
	}
	dir := filepath.Join(root, "Pollux", "Windows")
	path := filepath.Join(dir, "funnel-pin.dpapi")
	switch args[0] {
	case "clear-pin":
		err := os.Remove(path)
		if os.IsNotExist(err) {
			return nil
		}
		return err
	case "set-pin":
		raw, err := io.ReadAll(io.LimitReader(os.Stdin, 128))
		if err != nil {
			return err
		}
		defer clear(raw)
		lines := strings.Split(strings.TrimSuffix(strings.ReplaceAll(string(raw), "\r\n", "\n"), "\n"), "\n")
		if len(lines) != 2 || lines[0] != lines[1] {
			return errors.New("PIN entries must match")
		}
		verifier, err := funnel.NewPIN(lines[0])
		if err != nil {
			return err
		}
		blob, err := protect(verifier, true)
		if err != nil {
			return err
		}
		if err = os.MkdirAll(dir, 0700); err != nil {
			return err
		}
		f, err := os.CreateTemp(dir, ".pin-*")
		if err != nil {
			return err
		}
		defer os.Remove(f.Name())
		_, err = f.Write(blob)
		if err == nil {
			err = f.Sync()
		}
		if closeErr := f.Close(); err == nil {
			err = closeErr
		}
		if err != nil {
			return err
		}
		return os.Rename(f.Name(), path)
	default:
		blob, err := os.ReadFile(path)
		if os.IsNotExist(err) {
			return funnel.Run(args[1], nil)
		}
		if err != nil {
			return err
		}
		verifier, err := protect(blob, false)
		if err != nil || len(verifier) == 0 {
			return errors.New("cannot unlock Funnel PIN. Set it again under this Windows account")
		}
		return funnel.Run(args[1], verifier)
	}
}

func serveHost(args []string) error {
	if (len(args) == 2 && args[0] == "funnel") || (len(args) == 1 && (args[0] == "set-pin" || args[0] == "clear-pin")) {
		return funnelSettings(args)
	}
	pairing := len(args) == 2 && args[0] == "qr"
	if !pairing && (len(args) != 1 || (args[0] != "install" && args[0] != "serve")) {
		return errors.New("expected install or serve")
	}
	install := args[0] == "install"
	dir := filepath.Join(os.Getenv("LOCALAPPDATA"), "Pollux", "Windows")
	if !filepath.IsAbs(dir) {
		return errors.New("missing LOCALAPPDATA")
	}
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	keys := filepath.Join(dir, "authorized_keys")
	user := os.Getenv("USERNAME")
	if user == "" {
		return errors.New("missing Windows username")
	}
	host, err := identity(dir, install)
	if err != nil {
		return err
	}
	pin := ssh.FingerprintSHA256(host.PublicKey())
	if pairing {
		return pair(args[1], user, pin, pairingCredential{})
	}
	fmt.Printf("Windows SSH user: %s\nHost fingerprint: %s\nPollux public keys: %s\n", user, pin, keys)
	if install {
		f, err := os.OpenFile(keys, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0600)
		if err != nil {
			return err
		}
		return f.Close()
	}
	origin := "http://localhost:8791"
	if name := os.Getenv("RELAY_HOST"); name != "" {
		if ui := os.Getenv("RELAY_UI_HOST"); ui != "" {
			name = ui
		}
		origin = "https://" + name
	}
	conf := &ssh.ServerConfig{MaxAuthTries: 1, KeyboardInteractiveCallback: func(c ssh.ConnMetadata, ask ssh.KeyboardInteractiveChallenge) (*ssh.Permissions, error) {
		if c.User() != user {
			return nil, errors.New("unknown account")
		}
		nonce := make([]byte, 32)
		rand.Read(nonce)
		challenge := append([]byte(winauth.Prefix(pin)), nonce...)
		authorized, err := os.ReadFile(keys)
		if err != nil {
			return nil, err
		}
		answers, err := ask(winauth.Method, winauth.Hints(authorized, origin), []string{base64.StdEncoding.EncodeToString(challenge)}, []bool{false})
		if err != nil || len(answers) != 1 {
			return nil, errors.New("missing assertion")
		}
		// Honor revocations made during the WebAuthn prompt.
		data, err := os.ReadFile(keys)
		if err != nil {
			return nil, err
		}
		return nil, winauth.Verify(answers[0], challenge, origin, data)
	}}
	conf.AddHostKey(host)
	l, err := net.Listen("tcp4", net.JoinHostPort("127.0.0.1", os.Getenv("SSH_PORT")))
	if err != nil {
		return err
	}
	defer l.Close()
	fmt.Println("Pollux Windows SSH listening on", l.Addr())
	updates.pin = savedPINHash()
	go updates.schedule()
	slots := make(chan struct{}, 8)
	for {
		conn, err := l.Accept()
		if err != nil {
			return err
		}
		select {
		case slots <- struct{}{}:
			go func() { defer func() { <-slots }(); serveSSH(conn, conf) }()
		default:
			conn.Close()
		}
	}
}

func serveSSH(conn net.Conn, conf *ssh.ServerConfig) {
	defer conn.Close()
	conn.SetDeadline(time.Now().Add(100 * time.Second))
	server, channels, global, err := ssh.NewServerConn(conn, conf)
	if err != nil {
		return
	}
	defer server.Close()
	conn.SetDeadline(time.Time{})
	go ssh.DiscardRequests(global)
	slots := make(chan struct{}, 6)
	view := &viewer{}
	for next := range channels {
		if next.ChannelType() != "session" {
			next.Reject(ssh.Prohibited, "session only")
			continue
		}
		select {
		case slots <- struct{}{}:
			go func() { defer func() { <-slots }(); serveChannel(next, view) }()
		default:
			next.Reject(ssh.ResourceShortage, "session limit")
		}
	}
}

func serveChannel(next ssh.NewChannel, v *viewer) {
	ch, reqs, err := next.Accept()
	if err != nil {
		return
	}
	defer ch.Close()
	var pty struct {
		Term             string
		Cols, Rows, X, Y uint32
		Modes            string
	}
	for req := range reqs {
		if req.Type == "pty-req" {
			req.Reply(ssh.Unmarshal(req.Payload, &pty) == nil, nil)
			continue
		}
		var cmd struct{ Command string }
		if req.Type != "exec" || ssh.Unmarshal(req.Payload, &cmd) != nil {
			req.Reply(false, nil)
			continue
		}
		switch cmd.Command {
		case "tmux new-session -A -s relay":
			if pty.Term == "" || !desk.attach(v, pty.Cols, pty.Rows) {
				req.Reply(false, nil)
				return
			}
			req.Reply(true, nil)
			go func() {
				for r := range reqs {
					var size struct{ Cols, Rows, X, Y uint32 }
					ok := r.Type == "window-change" && ssh.Unmarshal(r.Payload, &size) == nil
					if ok {
						desk.resize(v, size.Cols, size.Rows)
					}
					r.Reply(ok, nil)
				}
			}()
			desk.interact(v, ch)
		case "relay-apps":
			req.Reply(true, nil)
			go ssh.DiscardRequests(reqs)
			serveApp(ch, ch, func(r request) (any, error) {
				if strings.HasPrefix(r.Action, "tmux.") {
					return desk.action(v, r)
				}
				if strings.HasPrefix(r.Action, "update.") {
					return updates.action(r)
				}
				return handle(r)
			})
		case "relay-codex":
			req.Reply(true, nil)
			go ssh.DiscardRequests(reqs)
			proxyCodex(ch)
		default:
			req.Reply(false, nil)
			return
		}
		ch.SendRequest("exit-status", false, ssh.Marshal(struct{ Code uint32 }{0}))
		return
	}
}

var codexMu sync.Mutex
var codexProcess *exec.Cmd

func codexPath() string {
	if path := os.Getenv("POLLUX_CODEX"); path != "" {
		return path
	}
	return "codex.exe"
}

func ensureCodex(socket string) error {
	codexMu.Lock()
	defer codexMu.Unlock()
	if codexProcess != nil {
		return nil
	}
	cmd := exec.Command(codexPath(), "app-server", "--listen", "unix://"+socket)
	cmd.Stderr = os.Stderr
	if err := cmd.Start(); err != nil {
		return err
	}
	codexProcess = cmd
	go func() { cmd.Wait(); codexMu.Lock(); codexProcess = nil; codexMu.Unlock() }()
	return nil
}

func proxyCodex(ch ssh.Channel) {
	socket := filepath.Join(os.Getenv("LOCALAPPDATA"), "Pollux", "rpc", "relay.sock")
	if err := ensureCodex(socket); err != nil {
		fmt.Fprintln(os.Stderr, err)
		return
	}
	for i := 0; i < 100; i++ {
		if _, err := os.Stat(socket); err == nil {
			break
		}
		time.Sleep(100 * time.Millisecond)
	}
	cmd := exec.Command(codexPath(), "app-server", "proxy", "--sock", socket)
	cmd.Stdout = ch
	cmd.Stderr = os.Stderr
	in, err := cmd.StdinPipe()
	if err != nil {
		return
	}
	if cmd.Start() != nil {
		return
	}
	go func() { io.Copy(in, ch); in.Close() }()
	cmd.Wait()
}
