package main

import (
	"context"
	"io"
	"os"
	"os/exec"

	"github.com/UserExistsError/conpty"
	"golang.org/x/crypto/ssh"
	"golang.org/x/sys/windows"
)

// ConPTY belongs only to the attached client. The detached psmux server
// owns all windows, processes and scrollback across host replacement.
func attachTerminal(ch ssh.Channel, req *ssh.Request, reqs <-chan *ssh.Request, cols, rows uint32) {
	m := mux("relay")
	exe, err := exec.LookPath(m.program)
	home := os.Getenv("USERPROFILE")
	if err != nil || m.ensure(home) != nil {
		req.Reply(false, nil)
		return
	}
	size := func(w, h uint32) (int, int) { return int(max(10, min(w, 500))), int(max(2, min(h, 250))) }
	line := windows.ComposeCommandLine([]string{exe, "attach-session", "-t", m.target()})
	pty, err := conpty.Start(line, conpty.ConPtyDimensions(size(cols, rows)), conpty.ConPtyWorkDir(home))
	if err != nil {
		req.Reply(false, nil)
		return
	}
	defer pty.Close()
	req.Reply(true, nil)
	disconnected := make(chan struct{}, 2)
	go func() {
		io.Copy(ch, pty)
		disconnected <- struct{}{}
		// ClosePseudoConsole can block until all output drains.
		io.Copy(io.Discard, pty)
	}()
	go func() { io.Copy(pty, ch); disconnected <- struct{}{} }()
	exited := make(chan struct{})
	go func() { pty.Wait(context.Background()); close(exited) }()
	for {
		select {
		case <-exited:
			return
		case <-disconnected:
		case r, ok := <-reqs:
			if ok {
				var dims struct{ Cols, Rows, X, Y uint32 }
				resize := r.Type == "window-change" && ssh.Unmarshal(r.Payload, &dims) == nil
				if resize {
					pty.Resize(size(dims.Cols, dims.Rows))
				}
				r.Reply(resize, nil)
				continue
			}
		}
		if client, err := os.FindProcess(pty.Pid()); err == nil {
			client.Kill()
			client.Release()
		}
		<-exited
		return
	}
}
