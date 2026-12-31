package main

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

// The daemon survives a client disconnect. All SSH sessions share one job.
type updateManager struct {
	mu            sync.Mutex
	state, latest string
	pin           string
}

var updates updateManager
var versionPattern = regexp.MustCompile(`^v(0|[1-9][0-9]{0,7})\.(0|[1-9][0-9]{0,7})\.(0|[1-9][0-9]{0,7})$`)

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
			_, _ = u.action(request{Action: "update.stage"})
		}
	}
}

type updateStatus struct {
	Current, Latest, Pending, State string
	CanRestart                      bool
	RestartBlocked                  string
}

// The running gate already validated this DPAPI file. Require the same PIN
// after restart so a temporary or changed desktop code cannot lock out a phone.
func savedPINHash() string {
	if os.Getenv("POLLUX_RESTART_MODE") != "funnel" {
		return ""
	}
	data, err := os.ReadFile(filepath.Join(os.Getenv("LOCALAPPDATA"), "Pollux", "Windows", "funnel-pin.dpapi"))
	if err != nil || len(data) == 0 {
		return ""
	}
	return fmt.Sprintf("%x", sha256.Sum256(data))
}

func newerVersion(tag, current string) bool {
	a, b := versionPattern.FindStringSubmatch(tag), versionPattern.FindStringSubmatch(current)
	if a == nil || b == nil {
		return false
	}
	for i := 1; i <= 3; i++ {
		x, _ := strconv.Atoi(a[i])
		y, _ := strconv.Atoi(b[i])
		if x != y {
			return x > y
		}
	}
	return false
}

func (u *updateManager) restartBlock(current, pending string) string {
	if !newerVersion(pending, current) {
		return "No newer update is staged."
	}
	if u.state == "checking" || u.state == "staging" || u.state == "restarting" {
		return "Update in progress. Refresh shortly."
	}
	switch os.Getenv("POLLUX_RESTART_MODE") {
	case "private":
	case "funnel":
		if u.pin == "" || savedPINHash() != u.pin {
			return "Remote restart requires an unchanged fixed Funnel PIN. Set it and restart locally first."
		}
	default:
		return "Restart Pollux locally to enable remote updates."
	}
	root := filepath.Join(updateDir(), pending)
	if versionFile(filepath.Join(root, "VERSION")) != pending {
		return "Staged version mismatch. Check the desktop."
	}
	for _, file := range []string{"Host.ps1", "Pollux.ps1", "Update.ps1", "pollux.exe", "pollux-apps.exe", "public/index.html", "public/app.js", "public/worker.js", "public/ssh.wasm"} {
		info, err := os.Stat(filepath.Join(root, file))
		if err != nil || !info.Mode().IsRegular() || info.Size() == 0 {
			return "Incomplete staged update. Check the desktop."
		}
	}
	return ""
}

func (u *updateManager) action(r request) (updateStatus, error) {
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
	result := updateStatus{Current: current, Pending: pending}
	if pending != "" {
		result.RestartBlocked = u.restartBlock(current, pending)
		result.CanRestart = result.RestartBlocked == ""
	}
	switch r.Action {
	case "update.restart":
		if pending == "" || r.Target != pending {
			return updateStatus{}, errors.New("Staged version changed. Refresh Updates.")
		}
		if !result.CanRestart {
			return updateStatus{}, errors.New(result.RestartBlocked)
		}
		u.state = "restarting"
		result.CanRestart = false
		// Give the SSH channel time to deliver the acknowledgement. Only the
		// supervising Host.ps1 treats this exit code as an update request.
		time.AfterFunc(2*time.Second, func() {
			u.mu.Lock()
			defer u.mu.Unlock()
			u.state = ""
			if versionFile(filepath.Join(updateDir(), "pending")) == pending && u.restartBlock(current, pending) == "" {
				os.Exit(42)
			}
		})
	case "update.status":
	case "update.stage", "update.check":
		if pending == "" && u.state != "checking" && u.state != "staging" && u.state != "restarting" {
			flag := "-CheckForUpdates"
			u.state = "checking"
			if r.Action == "update.stage" {
				flag = "-UpdateNow"
				u.state = "staging"
			}
			u.latest = ""
			go u.run(engine, dir, flag)
		}
	default:
		return updateStatus{}, errors.New("Unknown update action")
	}
	result.Latest, result.State = u.latest, u.state
	return result, nil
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
