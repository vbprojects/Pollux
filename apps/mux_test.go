//go:build !windows

package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// Exercise the Windows command dialect with an argv-recording CLI fixture.
// The Windows browser test covers the real server and its ConPTY client.
func TestPsmuxCommands(t *testing.T) {
	home := t.TempDir()
	t.Setenv("PATH", home)
	t.Setenv("LOG", filepath.Join(home, "requests"))
	t.Setenv("POLLUX_CODEX", `C:\My Tools\codex.exe`)
	script := `#!/bin/sh
printf '%s\n' "$@" >> "$LOG"
case "$1" in
has-session) test -f "$LOG.live";;
new-session) : > "$LOG.live";;
list-windows) printf '@2 1 1 Windows PowerShell\r\n';;
esac
`
	if err := os.WriteFile(filepath.Join(home, "psmux.exe"), []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	m := multiplexer{program: "psmux.exe", name: "relay"}
	for i := 0; i < 2; i++ {
		if err := m.ensure(home); err != nil {
			t.Fatal(err)
		}
	}
	list, err := m.action(request{Action: "tmux.list"})
	if err != nil {
		t.Fatal(err)
	}
	items := list.([]window)
	if len(items) != 1 || items[0] != (window{"@2", "Windows PowerShell", "1", true}) {
		t.Fatal(items)
	}
	for _, action := range []string{"tmux.select", "tmux.new", "tmux.previous", "tmux.resume"} {
		if _, err := m.action(request{Action: action, Target: "@2"}); err != nil {
			t.Fatal(err)
		}
	}
	log, err := os.ReadFile(os.Getenv("LOG"))
	if err != nil {
		t.Fatal(err)
	}
	if strings.Count(string(log), "new-session\n") != 1 {
		t.Fatal(string(log))
	}
	for _, want := range []string{"new-session\n-d\n-s\nrelay\n-c\n" + home, "select-window\n-t\nrelay:@2", "last-window\n-t\nrelay", "new-window\n-t\nrelay:\n-n\nCodex\n--\n" + os.Getenv("POLLUX_CODEX") + "\nresume"} {
		if !strings.Contains(string(log), want) {
			t.Fatalf("missing %q in %s", want, log)
		}
	}
}

func TestPrivateEditorDirectory(t *testing.T) {
	home := t.TempDir()
	path, err := editorAddress(home)
	if err != nil {
		t.Fatal(err)
	}
	dir := filepath.Dir(path)
	defer os.Remove(dir)
	if err := os.Chmod(dir, 0755); err != nil {
		t.Fatal(err)
	}
	if _, err := editorAddress(home); err == nil {
		t.Fatal("accepted shared RPC directory")
	}
}
