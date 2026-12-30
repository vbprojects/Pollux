package main

import (
	"golang.org/x/crypto/ssh"
	"golang.org/x/net/websocket"
	"io"
)

type channel struct {
	io.Reader
	io.Writer
	io.Closer
}

// Codex proxy carries the local Unix socket's WebSocket protocol over a
// non-PTY SSH channel. NewClient never dials the URL on the network.
func serveRPC(client *ssh.Client, requests <-chan string) {
	defer send("rpc", "")
	session, err := client.NewSession()
	if err != nil {
		return
	}
	defer session.Close()
	in, err := session.StdinPipe()
	if err != nil {
		return
	}
	out, err := session.StdoutPipe()
	if err != nil {
		return
	}
	session.Stderr = io.Discard
	if session.Start(rpcCommand) != nil {
		return
	}
	cfg, err := websocket.NewConfig("ws://localhost/", "http://localhost")
	if err != nil {
		return
	}
	ws, err := websocket.NewClient(cfg, channel{out, in, session})
	if err != nil {
		return
	}
	ws.MaxPayloadBytes = 16 << 20
	done := make(chan struct{})
	go func() {
		defer close(done)
		for {
			var line string
			if websocket.Message.Receive(ws, &line) != nil {
				return
			}
			send("rpc", line)
		}
	}()
	for {
		select {
		case <-done:
			return
		case msg, ok := <-requests:
			if !ok || websocket.Message.Send(ws, msg) != nil {
				return
			}
		}
	}
}
