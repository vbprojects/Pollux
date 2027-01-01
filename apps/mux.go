package main

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"regexp"
	"runtime"
	"strings"
	"time"
)

// The wire names remain tmux.* for existing clients and authorized_keys.
// Only fixed session names and IDs returned by the multiplexer are targets.
type multiplexer struct {
	program, name string
	flags         []string
}

func mux(name string) multiplexer {
	m := multiplexer{program: "tmux", name: name}
	if runtime.GOOS == "windows" && os.Getenv("POLLUX_CYGWIN") != "1" {
		m.program = "psmux.exe"
	} else if name == "pollux-nvim" {
		m.flags = []string{"-L", name, "-f", "/dev/null"}
	}
	return m
}

func (m multiplexer) target() string {
	if m.program == "tmux" {
		return "=" + m.name
	}
	return m.name
}

func (m multiplexer) run(args ...string) ([]byte, error) {
	return run(nil, m.program, append(m.flags, args...)...)
}

func (m multiplexer) ensure(home string, command ...string) error {
	exists := func() bool { _, err := m.run("has-session", "-t", m.target()); return err == nil }
	if exists() {
		return nil
	}
	args := []string{"new-session", "-d", "-s", m.name, "-c", home}
	if len(command) > 0 {
		args = append(append(args, "--"), command...)
	}
	// Do not let a detached server inherit pipes to an SSH request.
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, m.program, append(m.flags, args...)...)
	cmd.Dir = home
	// A concurrent request may have created the same session.
	if err := cmd.Run(); err != nil && !exists() {
		return err
	}
	return nil
}

var windowID = regexp.MustCompile(`^@[0-9]+$`)

func (m multiplexer) action(r request) (any, error) {
	switch r.Action {
	case "tmux.list", "tmux.select":
		data, err := m.run("list-windows", "-t", m.target(), "-F", "#{window_id} #{window_active} #{window_panes} #{window_name}")
		if err != nil {
			return nil, err
		}
		windows := []window{}
		for _, line := range strings.Split(string(data), "\n") {
			parts := strings.SplitN(strings.TrimSuffix(line, "\r"), " ", 4)
			if len(parts) != 4 || !windowID.MatchString(parts[0]) {
				continue
			}
			if r.Action == "tmux.select" && r.Target == parts[0] {
				_, err = m.run("select-window", "-t", m.name+":"+parts[0])
				return true, err
			}
			windows = append(windows, window{parts[0], parts[3], parts[2], parts[1] == "1"})
		}
		if r.Action == "tmux.select" {
			return nil, errors.New("Window unavailable. Refresh the list.")
		}
		return windows, nil
	case "tmux.previous":
		_, err := m.run("last-window", "-t", m.target())
		return true, err
	case "tmux.new", "tmux.codex", "tmux.resume":
		args := []string{"new-window", "-t", m.name + ":"}
		if m.program == "tmux" {
			args = append(args, "-c", "#{pane_current_path}")
		}
		if r.Action != "tmux.new" {
			if m.program == "psmux.exe" {
				exe := os.Getenv("POLLUX_CODEX")
				if exe == "" {
					exe = "codex.exe"
				}
				args = append(args, "-n", "Codex", "--", exe)
				if r.Action == "tmux.resume" {
					args = append(args, "resume")
				}
			} else {
				command := "codex"
				if r.Action == "tmux.resume" {
					command += " resume"
				}
				args = append(args, "-n", "Codex", command+" || { echo 'Check Codex CLI on the host. Press Enter to close.'; read reply; }")
			}
		}
		_, err := m.run(args...)
		return true, err
	}
	return nil, errors.New("Unknown window action")
}
