package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync"

	"github.com/UserExistsError/conpty"
	"golang.org/x/crypto/ssh"
	"golang.org/x/sys/windows"
)

type terminal struct {
	// Serialize console controls with process teardown. Keep draining output while
	// ClosePseudoConsole flushes the last bytes to the pipe.
	control  sync.Mutex
	closed   bool
	id, name string
	pty      *conpty.ConPty
	history  []byte
}

func (t *terminal) resize(cols, rows int) {
	t.control.Lock()
	defer t.control.Unlock()
	if !t.closed {
		t.pty.Resize(cols, rows)
	}
}

func (t *terminal) write(b []byte) error {
	t.control.Lock()
	defer t.control.Unlock()
	if t.closed {
		return errors.New("terminal closed")
	}
	_, err := t.pty.Write(b)
	return err
}

type viewer struct {
	out        chan []byte
	stop       chan struct{}
	cols, rows int
}

type desktop struct {
	sync.Mutex
	viewer           *viewer
	active, previous *terminal
	tabs             []*terminal
	seq              int
}

var desk desktop

func (d *desktop) publish(b []byte) {
	if d.viewer == nil {
		return
	}
	select {
	case d.viewer.out <- b:
	default:
		// A stalled mobile connection must never block a background process.
		close(d.viewer.stop)
		d.viewer = nil
	}
}
func (d *desktop) selectTab(t *terminal) {
	if d.active != t {
		d.previous = d.active
		d.active = t
	}
	if v := d.viewer; v != nil {
		go t.resize(v.cols, v.rows)
		d.publish(append([]byte("\x1bc"), t.history...))
	}
}
func (d *desktop) start(action string, cols, rows int) error {
	if len(d.tabs) >= 12 {
		return errors.New("Close a terminal with exit first (12 maximum)")
	}
	name := "PowerShell"
	cmd := []string{filepath.Join(os.Getenv("SystemRoot"), "System32", "WindowsPowerShell", "v1.0", "powershell.exe"), "-NoLogo"}
	if action == "tmux.codex" || action == "tmux.resume" {
		name = "Codex"
		cmd = []string{codexPath()}
		if action == "tmux.resume" {
			cmd = append(cmd, "resume")
		}
	}
	pty, err := conpty.Start(windows.ComposeCommandLine(cmd), conpty.ConPtyDimensions(cols, rows), conpty.ConPtyWorkDir(os.Getenv("USERPROFILE")))
	if err != nil {
		return err
	}
	d.seq++
	t := &terminal{id: fmt.Sprint("@", d.seq), name: fmt.Sprintf("%s %d", name, d.seq), pty: pty}
	d.tabs = append(d.tabs, t)
	d.selectTab(t)
	go d.read(t)
	go func() {
		pty.Wait(context.Background())
		d.Lock()
		for i, tab := range d.tabs {
			if tab == t {
				d.tabs = append(d.tabs[:i], d.tabs[i+1:]...)
				break
			}
		}
		if d.active == t {
			d.active = nil
			if len(d.tabs) > 0 {
				d.selectTab(d.tabs[0])
			} else if d.viewer != nil {
				close(d.viewer.stop)
				d.viewer = nil
			}
		}
		if d.previous == t {
			d.previous = nil
		}
		d.Unlock()
		t.control.Lock()
		t.closed = true
		t.control.Unlock()
		pty.Close()
	}()
	return nil
}

func (d *desktop) read(t *terminal) {
	const limit = 256 << 10
	for {
		buf := make([]byte, 8192)
		n, err := t.pty.Read(buf)
		if n > 0 {
			d.Lock()
			t.history = append(t.history, buf[:n]...)
			if len(t.history) > limit {
				t.history = t.history[len(t.history)-limit:]
			}
			if d.active == t {
				d.publish(buf[:n])
			}
			d.Unlock()
		}
		if err != nil || n == 0 {
			return
		}
	}
}

func (d *desktop) attach(v *viewer, w, h uint32) bool {
	d.Lock()
	defer d.Unlock()
	if v.out != nil {
		return false
	}
	v.cols, v.rows = dimensions(w, h)
	if d.active == nil && d.start("tmux.new", v.cols, v.rows) != nil {
		return false
	}
	if d.viewer != nil {
		close(d.viewer.stop)
	}
	v.out = make(chan []byte, 128)
	v.stop = make(chan struct{})
	d.viewer = v
	d.selectTab(d.active)
	return true
}
func dimensions(w, h uint32) (int, int) { return int(max(10, min(w, 500))), int(max(2, min(h, 250))) }
func (d *desktop) resize(v *viewer, w, h uint32) {
	d.Lock()
	if d.viewer != v {
		d.Unlock()
		return
	}
	cols, rows := dimensions(w, h)
	v.cols, v.rows = cols, rows
	t := d.active
	d.Unlock()
	t.resize(cols, rows)
}
func (d *desktop) interact(v *viewer, ch ssh.Channel) {
	defer func() {
		d.Lock()
		if d.viewer == v {
			d.viewer = nil
		}
		d.Unlock()
	}()
	done := make(chan struct{})
	go func() {
		defer close(done)
		b := make([]byte, 8192)
		for {
			n, err := ch.Read(b)
			if err != nil {
				return
			}
			d.Lock()
			t, active := d.active, d.viewer == v
			d.Unlock()
			if !active {
				return
			}
			if err = t.write(b[:n]); err != nil {
				return
			}
		}
	}()
	for {
		select {
		case b := <-v.out:
			if _, err := ch.Write(b); err != nil {
				return
			}
		case <-done:
			return
		case <-v.stop:
			return
		}
	}
}
func (d *desktop) action(v *viewer, r request) (any, error) {
	d.Lock()
	defer d.Unlock()
	if d.viewer != v {
		return nil, errors.New("Reconnect to control the active desktop")
	}
	switch r.Action {
	case "tmux.list":
		rows := []window{}
		for _, t := range d.tabs {
			rows = append(rows, window{t.id, t.name, "1", t == d.active})
		}
		return rows, nil
	case "tmux.select", "tmux.previous":
		for _, t := range d.tabs {
			if (r.Action == "tmux.previous" && t == d.previous) || (r.Action == "tmux.select" && t.id == r.Target) {
				d.selectTab(t)
				return true, nil
			}
		}
		return nil, errors.New("Window unavailable")
	}
	switch r.Action {
	case "tmux.new", "tmux.codex", "tmux.resume":
		return true, d.start(r.Action, v.cols, v.rows)
	}
	return nil, errors.New("Unknown terminal action")
}
