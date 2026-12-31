package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestRestartEligibility(t *testing.T) {
	t.Setenv("LOCALAPPDATA", t.TempDir())
	t.Setenv("POLLUX_RESTART_MODE", "private")
	const current, pending = "v0.4.9", "v0.4.10"
	root := filepath.Join(updateDir(), pending)
	if err := os.MkdirAll(filepath.Join(root, "public"), 0700); err != nil {
		t.Fatal(err)
	}
	write := func(file, data string) {
		if err := os.WriteFile(file, []byte(data), 0600); err != nil {
			t.Fatal(err)
		}
	}
	u := new(updateManager)
	check := func(allowed bool) {
		t.Helper()
		if reason := u.restartBlock(current, pending); (reason == "") != allowed {
			t.Fatalf("expected eligibility %v, got %q", allowed, reason)
		}
	}
	write(filepath.Join(root, "VERSION"), pending)
	check(false)
	for _, file := range []string{"Host.ps1", "Pollux.ps1", "Update.ps1", "pollux.exe", "pollux-apps.exe", "public/index.html", "public/app.js", "public/worker.js", "public/ssh.wasm"} {
		write(filepath.Join(root, file), "fixture")
	}
	check(true)
	for _, tag := range []string{"", current, "v0.4.8", "v0.4.010", "../other"} {
		if newerVersion(tag, current) {
			t.Fatal("accepted", tag)
		}
	}
	u.state = "restarting"
	check(false)
	u.state = ""
	t.Setenv("POLLUX_RESTART_MODE", "funnel")
	check(false)
	pin := filepath.Join(filepath.Dir(updateDir()), "funnel-pin.dpapi")
	write(pin, "original")
	u.pin = savedPINHash()
	check(true)
	write(pin, "changed")
	check(false)
}
