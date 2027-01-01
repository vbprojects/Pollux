// pollux-apps handles a single request on an SSH exec channel, then exits.
package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	_ "embed"
	"encoding/csv"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"
)

//go:embed kernel.py
var kernel string

type request struct{ Action, Target, Text, Revision string }
type device struct {
	HostName     string
	TailscaleIPs []string
	Online       bool
}
type window struct {
	ID, Name, Panes string
	Active          bool
}

func main() {
	if len(os.Args) > 1 {
		var err error
		if (len(os.Args) == 5 || len(os.Args) == 7) && os.Args[1] == "pair" {
			var public pairingCredential
			if len(os.Args) == 7 {
				if data, readErr := os.ReadFile(os.Args[6]); readErr == nil {
					public = pairingKey(data, os.Args[5])
				}
			}
			err = pair(os.Args[2], os.Args[3], os.Args[4], public)
		} else {
			err = serveHost(os.Args[1:])
		}
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		return
	}
	serveApp(os.Stdin, os.Stdout, handle)
}
func serveApp(in io.Reader, out io.Writer, action func(request) (any, error)) {
	fmt.Fprintln(out, "POLLUX-APPS/1")
	var r request
	data, err := io.ReadAll(io.LimitReader(in, (512<<10)+2))
	var result any
	if err != nil || len(data) > (512<<10)+1 || json.Unmarshal(data, &r) != nil || len(r.Text) > 64<<10 {
		err = errors.New("Invalid request or text exceeds 64 KiB")
	} else {
		result, err = action(r)
	}
	if err != nil {
		result = map[string]string{"error": err.Error()}
	}
	json.NewEncoder(out).Encode(result)
}

type limited struct{ buf bytes.Buffer }

func (b *limited) Write(p []byte) (int, error) {
	if b.buf.Len()+len(p) > 1<<20 {
		return 0, errors.New("output too large")
	}
	return b.buf.Write(p)
}

func run(input []byte, program string, args ...string) ([]byte, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, program, args...)
	cmd.WaitDelay = time.Second
	cmd.Stdin = bytes.NewReader(input)
	var out limited
	cmd.Stdout = &out
	if cmd.Run() != nil {
		return nil, fmt.Errorf("Could not run %s. Check installation, permissions and output limits.", program)
	}
	return out.buf.Bytes(), nil
}

var windowID = regexp.MustCompile(`^@[0-9]+$`)

func handle(r request) (any, error) {
	switch r.Action {
	case "tmux.list", "tmux.select":
		data, err := run(nil, "tmux", "list-windows", "-t", "=relay", "-F", "#{window_id} #{window_active} #{window_panes} #{window_name}")
		if err != nil {
			return nil, err
		}
		windows := []window{}
		for _, line := range strings.Split(string(data), "\n") {
			parts := strings.SplitN(line, " ", 4)
			if len(parts) != 4 || !windowID.MatchString(parts[0]) {
				continue
			}
			if r.Action == "tmux.select" && r.Target == parts[0] {
				_, err = run(nil, "tmux", "select-window", "-t", "relay:"+parts[0])
				return true, err
			}
			windows = append(windows, window{parts[0], parts[3], parts[2], parts[1] == "1"})
		}
		if r.Action == "tmux.select" {
			return nil, errors.New("Window unavailable. Refresh the list.")
		}
		return windows, nil
	case "tmux.new", "tmux.codex", "tmux.resume":
		args := []string{"new-window", "-t", "relay:", "-c", "#{pane_current_path}"}
		if r.Action != "tmux.new" {
			command := "codex"
			if r.Action == "tmux.resume" {
				command += " resume"
			}
			args = append(args, "-n", "Codex", command+" || { echo 'Check Codex CLI on the host. Press Enter to close.'; read reply; }")
		}
		_, err := run(nil, "tmux", args...)
		return true, err
	case "gpu":
		data, err := run(nil, "nvidia-smi", "--query-gpu=index,name,utilization.gpu,memory.used,memory.total,temperature.gpu", "--format=csv,noheader,nounits")
		if err != nil {
			return nil, err
		}
		parser := csv.NewReader(bytes.NewReader(data))
		parser.TrimLeadingSpace = true
		parser.FieldsPerRecord = 6
		return parser.ReadAll()
	case "tailscale":
		data, err := run(nil, "tailscale", "status", "--json")
		if err != nil {
			return nil, err
		}
		var status struct {
			BackendState string
			Self         device
			Peer         map[string]device
		}
		err = json.Unmarshal(data, &status)
		return status, err
	case "notes.read", "notes.save":
		return notes(r)
	case "kernel.list", "kernel.run":
		data, _ := json.Marshal(r)
		out, err := run(data, "python3", "-I", "-c", kernel)
		if err != nil || !json.Valid(out) {
			return nil, errors.New("Check Python 3, jupyter_client and the kernel installation. Runs have a 25 second limit.")
		}
		return json.RawMessage(out), nil
	}
	return nil, errors.New("Unknown app action")
}

func revision(data []byte) string { return fmt.Sprintf("%x", sha256.Sum256(data)) }

func notes(r request) (any, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return nil, err
	}
	dir := filepath.Join(home, ".local", "share", "pollux")
	if err = os.MkdirAll(dir, 0700); err != nil {
		return nil, err
	}
	lock, err := lockNotes(dir)
	if err != nil {
		return nil, err
	}
	defer lock.Close()
	path := filepath.Join(dir, "notes.txt")
	var data []byte
	f, err := openNotes(path)
	if err == nil {
		defer f.Close()
		info, e := f.Stat()
		if e != nil || !info.Mode().IsRegular() {
			return nil, errors.New("Expected a regular notes file")
		}
		data, err = io.ReadAll(io.LimitReader(f, (64<<10)+1))
		if err != nil || len(data) > 64<<10 || !utf8.Valid(data) {
			return nil, errors.New("Notes must be UTF-8 text up to 64 KiB")
		}
	} else if !os.IsNotExist(err) {
		return nil, err
	}
	if r.Action == "notes.save" {
		if revision(data) != r.Revision {
			return nil, errors.New("Notes changed on the host. Copy your edits before reloading.")
		}
		data = []byte(r.Text)
		tmp, e := os.CreateTemp(dir, ".notes-*")
		if e != nil {
			return nil, e
		}
		defer os.Remove(tmp.Name())
		_, err = tmp.Write(data)
		closeErr := tmp.Close()
		if err != nil {
			return nil, err
		}
		if closeErr != nil {
			return nil, closeErr
		}
		if err = os.Rename(tmp.Name(), path); err != nil {
			return nil, err
		}
	}
	return map[string]string{"text": string(data), "revision": revision(data)}, nil
}
