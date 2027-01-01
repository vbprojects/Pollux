package main

import (
	"context"
	"encoding/asn1"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math/big"
	"net"
	"relay/internal/winauth"
	"strings"
	"syscall/js"
	"time"

	"github.com/coder/websocket"
	"golang.org/x/crypto/ssh"
)

var messages = make(chan js.Value, 256)
var b64 = base64.StdEncoding

func send(kind, value string) {
	js.Global().Call("postMessage", map[string]any{"kind": kind, "value": value})
}

type signer struct{ key ssh.PublicKey }

func (s signer) PublicKey() ssh.PublicKey { return s.key }

// The WebAuthn challenge is the exact SSH userauth payload, not its digest.
func (s signer) Sign(_ io.Reader, data []byte) (*ssh.Signature, error) {
	return signChallenge(data, nil)
}

func signChallenge(data []byte, ids []string) (*ssh.Signature, error) {
	challenge := b64.EncodeToString(data)
	if len(ids) == 0 {
		send("challenge", challenge)
	} else {
		hints := make([]any, len(ids))
		for i, id := range ids {
			hints[i] = id
		}
		js.Global().Call("postMessage", map[string]any{"kind": "challenge", "value": map[string]any{"challenge": challenge, "ids": hints}})
	}
	select {
	case m := <-messages:
		if m.Get("kind").String() != "assertion" {
			return nil, errors.New("missing assertion")
		}
		decode := func(field string) []byte { b, _ := b64.DecodeString(m.Get(field).String()); return b }
		auth := decode("auth")
		var pair struct{ R, S *big.Int }
		tail, err := asn1.Unmarshal(decode("signature"), &pair)
		if err != nil || len(tail) > 0 || len(auth) < 37 || auth[32]&1 == 0 {
			return nil, errors.New("invalid security key response")
		}
		// OpenSSH expects flags and counter followed by three SSH strings.
		extra := ssh.Marshal(struct {
			Origin             string
			Client, Extensions []byte
		}{
			js.Global().Get("location").Get("origin").String(), decode("client"), auth[37:]})
		return &ssh.Signature{Format: "webauthn-" + ssh.KeyAlgoSKECDSA256, Blob: ssh.Marshal(pair), Rest: append(auth[32:37:37], extra...)}, nil
	case <-time.After(80 * time.Second):
		return nil, errors.New("key timed out")
	}
}

type output struct{}

func (output) Write(p []byte) (int, error) { send("output", b64.EncodeToString(p)); return len(p), nil }

func run(m js.Value) error {
	probe := m.Get("kind").String() == "discover"
	var key ssh.PublicKey
	if !probe && m.Get("key").String() != "" {
		var err error
		key, _, _, _, err = ssh.ParseAuthorizedKey([]byte(m.Get("key").String()))
		if err != nil || key.Type() != ssh.KeyAlgoSKECDSA256 {
			return errors.New("invalid registered key")
		}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	ws, _, err := websocket.Dial(ctx, m.Get("url").String(), nil)
	if err != nil {
		return fmt.Errorf("forwarder unavailable: %w", err)
	}
	defer ws.CloseNow()
	conn := websocket.NetConn(context.Background(), ws, websocket.MessageBinary)
	// A dedicated discovery worker stops after host key exchange, before
	// SSH user authentication. It never receives a username or a credential.
	if probe {
		conn.SetDeadline(time.Now().Add(12 * time.Second))
		_, _, _, err := ssh.NewClientConn(conn, "desktop:22", &ssh.ClientConfig{
			HostKeyAlgorithms: []string{ssh.KeyAlgoED25519},
			HostKeyCallback: func(_ string, _ net.Addr, k ssh.PublicKey) error {
				send("candidate", ssh.FingerprintSHA256(k))
				return errors.New("discovery complete")
			}})
		return err
	}
	pin := m.Get("pin").String()
	backend := ""
	interactive := ssh.KeyboardInteractive(func(name, instruction string, questions []string, echoes []bool) ([]string, error) {
		if name != winauth.Method || len(questions) != 1 || len(echoes) != 1 || echoes[0] {
			return nil, errors.New("unknown SSH challenge")
		}
		data, err := b64.DecodeString(questions[0])
		prefix := winauth.Prefix(pin)
		if err != nil || len(data) != len(prefix)+32 || !strings.HasPrefix(string(data), prefix) {
			return nil, errors.New("invalid Windows challenge")
		}
		ids, err := winauth.ParseHints(instruction)
		if err != nil {
			return nil, errors.New("Invalid Windows security key list")
		}
		sig, err := signChallenge(data, ids)
		if err != nil {
			return nil, err
		}
		var extra struct {
			Origin             string
			Client, Extensions []byte
		}
		if ssh.Unmarshal(sig.Rest[5:], &extra) != nil || len(extra.Extensions) > 0 {
			return nil, errors.New("unsupported assertion extensions")
		}
		var public []byte
		if key != nil {
			public = key.Marshal()
		}
		answer, err := json.Marshal(winauth.Assertion{Key: public, Client: extra.Client, Blob: sig.Blob, Flags: sig.Rest[:5]})
		backend = "conpty"
		return []string{string(answer)}, err
	})
	methods := []ssh.AuthMethod{interactive}
	if key != nil {
		methods = []ssh.AuthMethod{ssh.PublicKeys(signer{key}), interactive}
	}
	config := &ssh.ClientConfig{User: m.Get("user").String(), Auth: methods,
		HostKeyAlgorithms: []string{ssh.KeyAlgoED25519},
		HostKeyCallback: func(_ string, _ net.Addr, k ssh.PublicKey) error {
			if ssh.FingerprintSHA256(k) != m.Get("pin").String() {
				return errors.New("Desktop fingerprint mismatch. Connection blocked. Verify the change on the desktop before replacing trust in Settings.")
			}
			send("verified", "")
			return nil
		}}
	conn.SetDeadline(time.Now().Add(100 * time.Second))
	c, ch, req, err := ssh.NewClientConn(conn, "desktop:22", config)
	if err != nil && key == nil && strings.Contains(err.Error(), "unable to authenticate") {
		return errors.New("SSH sign-in failed. Check the desktop policy and authorized key. For OpenSSH, supply the public key under OpenSSH.")
	}
	if err != nil {
		return err
	}
	conn.SetDeadline(time.Time{})
	client := ssh.NewClient(c, ch, req)
	defer client.Close()
	session, err := client.NewSession()
	if err != nil {
		return err
	}
	session.Stdout = output{}
	session.Stderr = output{}
	stdin, err := session.StdinPipe()
	if err != nil {
		return err
	}
	if err = session.RequestPty(termType, m.Get("rows").Int(), m.Get("cols").Int(), ssh.TerminalModes{}); err != nil {
		return err
	}
	if err = session.Start(sessionCommand); err != nil {
		return err
	}
	send("connected", backend)
	var rpc chan string
	var editor editorStream
	defer func() {
		if rpc != nil {
			close(rpc)
		}
	}()
	done := make(chan error, 1)
	go func() { done <- session.Wait() }()
	for {
		select {
		case err := <-done:
			var exit *ssh.ExitError
			if errors.As(err, &exit) && exit.ExitStatus() == 77 {
				return errors.New("Desktop policy blocked this SSH credential. Check the host setting and installed Pollux helper.")
			}
			return err
		case msg := <-messages:
			switch msg.Get("kind").String() {
			case "tool":
				data := msg.Get("value").String()
				if !editor.handle(client, data) {
					startTool(client, data)
				}
			case "request":
				if rpc == nil {
					rpc = make(chan string, 64)
					go serveRPC(client, rpc)
				}
				select {
				case rpc <- msg.Get("value").String():
				default:
					send("rpc", "")
				}
			case "input":
				_, err = io.WriteString(stdin, msg.Get("value").String())
			case "resize":
				err = session.WindowChange(msg.Get("rows").Int(), msg.Get("cols").Int())
			}
			if err != nil {
				return err
			}
		}
	}
}

func main() {
	js.Global().Set("onmessage", js.FuncOf(func(_ js.Value, args []js.Value) any {
		select {
		case messages <- args[0].Get("data"):
		default:
			send("closed", "Input buffer full")
		}
		return nil
	}))
	send("ready", "")
	err := run(<-messages)
	reason := "Detached"
	if err != nil {
		reason = err.Error()
	}
	send("closed", reason)
}
