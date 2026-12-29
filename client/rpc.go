package main

import (
	"bufio"
	"golang.org/x/crypto/ssh"
	"io"
)

// Separate, non-PTY SSH channel. Keep diagnostics out of the JSON stream.
// Failure here must leave the interactive terminal usable.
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
	done := make(chan struct{})
	go func() {
		defer close(done)
		scan := bufio.NewScanner(out)
		scan.Buffer(make([]byte, 65536), 16<<20)
		for scan.Scan() {
			if scan.Text() != "" {
				send("rpc", scan.Text())
			}
		}
	}()
	for {
		select {
		case <-done:
			return
		case msg, ok := <-requests:
			if !ok {
				return
			}
			if _, err := io.WriteString(in, msg+"\n"); err != nil {
				return
			}
		}
	}
}
