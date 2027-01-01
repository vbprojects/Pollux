package main

import (
	"bufio"
	"encoding/json"
	"io"
	"strings"
	"time"

	"golang.org/x/crypto/ssh"
)

// Only the fixed relay-apps command is needed on existing authorized keys.
// A single editor stream stays attached while the user switches launcher apps.
type editorStream struct {
	input chan string
	done  chan struct{}
}

func editorReply(data string) { send("result", `{"editor":`+data+`}`) }

func (stream *editorStream) handle(c *ssh.Client, data string) bool {
	if !strings.HasPrefix(data, `{"editor":`) {
		return false
	}
	var msg struct{ Editor string }
	if len(data) > 512<<10 || strings.ContainsAny(data, "\r\n") || json.Unmarshal([]byte(data), &msg) != nil {
		editorReply(`{"error":"Editor input too large or invalid."}`)
		return true
	}
	if stream.done != nil {
		select {
		case <-stream.done:
			stream.done = nil
		default:
		}
	}
	if stream.done == nil {
		if msg.Editor != "start" {
			return true
		}
		stream.input = make(chan string, 256)
		stream.done = make(chan struct{})
		go runEditor(c, stream.input, stream.done)
	}
	select {
	case stream.input <- data:
	default:
		editorReply(`{"error":"Editor input queue full. Check your changes."}`)
	}
	return true
}

func runEditor(c *ssh.Client, input <-chan string, done chan struct{}) {
	end := `{"closed":"Neovim disconnected. Check the host helper and SSH session limit."}`
	defer func() { close(done); editorReply(end) }()
	s, err := c.NewSession()
	if err != nil {
		return
	}
	defer s.Close()
	timer := time.AfterFunc(12*time.Second, func() { s.Close() })
	defer timer.Stop()
	out, err := s.StdoutPipe()
	if err != nil {
		return
	}
	in, err := s.StdinPipe()
	if err != nil || s.Start(appsCommand) != nil {
		return
	}
	const banner = "POLLUX-APPS/1\n"
	b := make([]byte, len(banner))
	if _, err = io.ReadFull(out, b); err != nil || string(b) != banner {
		return
	}
	if _, err = io.WriteString(in, "POLLUX-NVIM/1\n"+<-input+"\n"); err != nil {
		return
	}
	end = `{"closed":"Update the Pollux host helper to use Neovim."}`
	scanner := bufio.NewScanner(out)
	scanner.Buffer(nil, 4<<20)
	for scanner.Scan() {
		line := scanner.Bytes()
		if !json.Valid(line) {
			return
		}
		if timer.Stop() {
			end = `{"closed":"Neovim session ended."}`
			go func() {
				for {
					select {
					case <-done:
						return
					case data := <-input:
						if _, err := io.WriteString(in, data+"\n"); err != nil {
							s.Close()
							return
						}
					}
				}
			}()
		}
		if strings.HasPrefix(string(line), `{"closed":`) {
			end = string(line)
			return
		}
		editorReply(string(line))
	}
}
