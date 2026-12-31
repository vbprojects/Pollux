package main

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"syscall"
	"time"
)

// The daemon survives a client disconnect. All SSH sessions share one job.
type updateManager struct {
	mu            sync.Mutex
	state, latest string
}

var updates updateManager
var versionPattern = regexp.MustCompile(`^v[0-9]{1,8}\.[0-9]{1,8}\.[0-9]{1,8}$`)

func versionFile(path string) string {
	data, err := os.ReadFile(path)
	if v := strings.TrimSpace(string(data)); err == nil && versionPattern.MatchString(v) {
		return v
	}
	return ""
}

func updateDir() string {
	return filepath.Join(os.Getenv("LOCALAPPDATA"), "Pollux", "Windows", "updates")
}

// Keep scheduling in the versioned host, including upgrades from a v0.4.0 launcher.
func (u *updateManager) schedule() {
	ticker := time.NewTicker(time.Hour)
	defer ticker.Stop()
	for range ticker.C {
		if _, err := os.Stat(filepath.Join(updateDir(), "disabled")); os.IsNotExist(err) {
			_, _ = u.action("update.stage")
		}
	}
}

type updateStatus struct{ Current, Latest, Pending, State string }

func (u *updateManager) action(action string) (updateStatus, error) {
	exe, err := os.Executable()
	dir := filepath.Dir(exe)
	engine := os.Getenv("POLLUX_UPDATE_ENGINE")
	current := versionFile(filepath.Join(dir, "VERSION"))
	if err != nil || current == "" || !filepath.IsAbs(engine) {
		return updateStatus{}, errors.New("Start the standalone Windows host using Pollux.ps1 to manage updates.")
	}
	u.mu.Lock()
	defer u.mu.Unlock()
	pending := versionFile(filepath.Join(updateDir(), "pending"))
	switch action {
	case "update.status":
	case "update.stage", "update.check":
		if pending == "" && u.state != "checking" && u.state != "staging" {
			flag := "-CheckForUpdates"
			u.state = "checking"
			if action == "update.stage" {
				flag = "-UpdateNow"
				u.state = "staging"
			}
			u.latest = ""
			go u.run(engine, dir, flag)
		}
	default:
		return updateStatus{}, errors.New("Unknown update action")
	}
	return updateStatus{current, u.latest, pending, u.state}, nil
}

func (u *updateManager) run(engine, dir, flag string) {
	ctx, cancel := context.WithTimeout(context.Background(), 6*time.Minute)
	defer cancel()
	// Only fixed switches and host-owned paths reach the launcher.
	cmd := exec.CommandContext(ctx, engine, "-NoProfile", "-NonInteractive", "-File", filepath.Join(dir, "Pollux.ps1"), flag)
	cmd.Dir = dir
	cmd.Env = append(os.Environ(), "POLLUX_UPDATE_REPORT=1")
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	var out limited
	cmd.Stdout = &out
	cmd.WaitDelay = time.Second
	err := cmd.Run()
	u.mu.Lock()
	defer u.mu.Unlock()
	u.state = "failed"
	if err != nil {
		return
	}
	for _, line := range strings.Split(out.buf.String(), "\n") {
		if tag, ok := strings.CutPrefix(strings.TrimSpace(line), "POLLUX-LATEST "); ok && versionPattern.MatchString(tag) {
			u.latest = tag
			u.state = "checked"
			return
		}
	}
}
