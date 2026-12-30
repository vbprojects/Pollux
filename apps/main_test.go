package main

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestNotes(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)
	r := request{Action: "notes.save", Text: "first", Revision: revision(nil)}
	if _, err := handle(r); err != nil {
		t.Fatal(err)
	}
	r.Text = "conflicting"
	if _, err := handle(r); err == nil {
		t.Fatal("accepted stale revision")
	}
	path := filepath.Join(home, ".local/share/pollux/notes.txt")
	if got, err := os.ReadFile(path); err != nil || string(got) != "first" {
		t.Fatal(string(got), err)
	}
	if err := os.Rename(path, path+".bak"); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(path+".bak", path); err != nil {
		if runtime.GOOS == "windows" {
			t.Skip("symlinks require Developer Mode or elevated rights")
		}
		t.Fatal(err)
	}
	if _, err := handle(request{Action: "notes.read"}); err == nil {
		t.Fatal("followed symlink")
	}
}

func TestAllowlist(t *testing.T) {
	if _, err := handle(request{Action: "shell"}); err == nil {
		t.Fatal("unexpected command")
	}
	if runtime.GOOS == "windows" {
		return
	} // POSIX executable fixture below
	dir := t.TempDir()
	t.Setenv("PATH", dir)
	if err := os.WriteFile(filepath.Join(dir, "tmux"), []byte("#!/bin/sh\nif [ \"$1\" = list-windows ]; then echo '@4 1 3 name with spaces'; else test \"$3\" = relay:@4; fi\n"), 0700); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{"@4", "@99", "@4;", "-a", ""} {
		_, err := handle(request{Action: "tmux.select", Target: id})
		if (id == "@4") != (err == nil) {
			t.Fatal(id, err)
		}
	}
	var b limited
	if _, err := b.Write([]byte(strings.Repeat("x", (1<<20)+1))); err == nil {
		t.Fatal("output limit missing")
	}
}
