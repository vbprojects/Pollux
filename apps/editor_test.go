package main

import (
	"bufio"
	"encoding/json"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

func TestEditorFrameBoundary(t *testing.T) {
	input := bufio.NewReader(strings.NewReader(editorBanner + "second\n" + strings.Repeat("a", 512<<10+2)))
	for _, want := range []string{editorBanner, "second\n"} {
		if got, err := readFrame(input); err != nil || string(got) != want {
			t.Fatalf("%q %v", got, err)
		}
	}
	if _, err := readFrame(input); err == nil {
		t.Fatal("accepted oversized request")
	}
}

func TestEditorStream(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("use the disposable Windows integration runner for psmux")
	}
	if _, err := exec.LookPath("tmux"); err != nil {
		t.Skip("requires tmux")
	}
	if err := exec.Command("nvim", "--clean", "--headless", "-c", "if !has('nvim-0.10') | cquit | endif", "-c", "qa").Run(); err != nil {
		t.Skip("requires Neovim 0.10+")
	}
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)
	t.Setenv("TMUX_TMPDIR", home)
	t.Setenv("TMUX", "")
	t.Cleanup(func() { mux("pollux-nvim").run("kill-server") })
	for attempt := 0; attempt < 2; attempt++ {
		testEditorChannel(t, home, attempt == 0)
	}
}

func testEditorChannel(t *testing.T, home string, first bool) {
	t.Helper()
	r, w := io.Pipe()
	out, writer := io.Pipe()
	defer out.Close()
	defer w.Close()
	done := make(chan struct{})
	go func() {
		defer close(done)
		defer writer.Close()
		defer r.Close()
		serveApp(r, writer, handle)
	}()
	timer := time.AfterFunc(10*time.Second, func() { w.Close(); out.Close() })
	defer timer.Stop()
	reader := bufio.NewReader(out)
	if banner, _ := reader.ReadString('\n'); banner != "POLLUX-APPS/1\n" {
		t.Fatal(banner)
	}
	send := func(s string) {
		t.Helper()
		if _, err := io.WriteString(w, s+"\n"); err != nil {
			t.Fatal(err)
		}
	}
	frames := json.NewDecoder(reader)
	wait := func(key string) json.RawMessage {
		t.Helper()
		for {
			var frame map[string]json.RawMessage
			if err := frames.Decode(&frame); err != nil {
				t.Fatal(err)
			}
			if frame["closed"] != nil || frame["error"] != nil {
				t.Fatalf("editor response %s", frame)
			}
			if result := frame[key]; result != nil {
				return result
			}
		}
	}
	send(strings.TrimSuffix(editorBanner, "\n"))
	send(`{"editor":"start","cols":40,"rows":16}`)
	wait("ready")
	if first {
		send(`{"editor":"list"}`)
		wait("files")
		send(`{"editor":"input","text":"iHello<Esc>"}`)
		for !strings.Contains(string(wait("buffers")), `"modified":true`) {
		}
	} else {
		// The fresh SSH helper must see the original unsaved buffer.
		file := filepath.Join(home, "a file.txt")
		data, _ := json.Marshal(editorEvent{Editor: "save", Text: file})
		send(string(data))
		wait("save")
		if content, err := os.ReadFile(file); err != nil || strings.TrimSpace(string(content)) != "Hello" {
			t.Fatalf("save returned %q %v", content, err)
		}
	}
	w.Close()
	// Drain any queued redraw before checking channel shutdown.
	io.Copy(io.Discard, reader)
	select {
	case <-done:
	case <-time.After(3 * time.Second):
		t.Fatal("Neovim did not detach")
	}
}
