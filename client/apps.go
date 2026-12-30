package main

import (
	"encoding/json"
	"golang.org/x/crypto/ssh"
	"io"
	"time"
)

var slots = make(chan struct{}, 3)

func startTool(c *ssh.Client, request string) {
	var meta struct{ ID int }
	if json.Unmarshal([]byte(request), &meta) != nil {
		return
	}
	reply := func(body []byte, problem string) {
		b, _ := json.Marshal(struct {
			ID    int
			Body  string
			Error string
		}{meta.ID, string(body), problem})
		send("result", string(b))
	}
	if len(request) > 512<<10 {
		reply(nil, "Request too large")
		return
	}
	select {
	case slots <- struct{}{}:
	default:
		reply(nil, "Apps busy. Try again shortly.")
		return
	}
	go func() {
		defer func() { <-slots }()
		body := exchange(c, request)
		if !json.Valid(body) {
			reply(nil, "App unavailable. Check host setup, authorized_keys and SSH session limits.")
			return
		}
		reply(body, "")
	}()
}

// Confirm the helper before sending any data. Older keys default to tmux.
func exchange(c *ssh.Client, request string) []byte {
	s, err := c.NewSession()
	if err != nil {
		return nil
	}
	defer s.Close()
	timer := time.AfterFunc(35*time.Second, func() { s.Close() })
	defer timer.Stop()
	out, err := s.StdoutPipe()
	if err != nil {
		return nil
	}
	in, err := s.StdinPipe()
	if err != nil || s.Start(appsCommand) != nil {
		return nil
	}
	const banner = "POLLUX-APPS/1\n"
	b := make([]byte, len(banner))
	if _, err = io.ReadFull(out, b); err != nil || string(b) != banner {
		return nil
	}
	if _, err = io.WriteString(in, request+"\n"); err != nil || in.Close() != nil {
		return nil
	}
	data, err := io.ReadAll(io.LimitReader(out, (2<<20)+1))
	if err != nil || len(data) > 2<<20 || s.Wait() != nil {
		return nil
	}
	return data
}
