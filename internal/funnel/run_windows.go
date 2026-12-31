package funnel

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"time"
	"unsafe"

	"golang.org/x/net/netutil"
	"golang.org/x/sys/windows"
)

// Keep the foreground Tailscale session tied to the gate even if the helper
// is forcibly terminated. The non-inheritable job handle lives until exit.
func containChildren() error {
	job, err := windows.CreateJobObject(nil, nil)
	if err != nil {
		return err
	}
	var limits windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION
	limits.BasicLimitInformation.LimitFlags = windows.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
	if _, err = windows.SetInformationJobObject(job, windows.JobObjectExtendedLimitInformation, uintptr(unsafe.Pointer(&limits)), uint32(unsafe.Sizeof(limits))); err != nil {
		return err
	}
	return windows.AssignProcessToJobObject(job, windows.CurrentProcess())
}

func Run(cli string, verifier []byte) error {
	if verifier != nil && len(verifier) != verifierSize {
		return errors.New("damaged Funnel PIN verifier")
	}
	host := os.Getenv("RELAY_HOST")
	root := os.Getenv("LOCALAPPDATA")
	if host == "" || os.Getenv("RELAY_UI_HOST") != "" || !filepath.IsAbs(cli) || !filepath.IsAbs(root) {
		return errors.New("missing local Funnel configuration")
	}
	if err := containChildren(); err != nil {
		return fmt.Errorf("Funnel process isolation: %w", err)
	}
	audit, err := openAudit(filepath.Join(root, "Pollux", "Windows", "funnel.log"))
	if err != nil {
		return err
	}
	defer audit.close()
	ln, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		return err
	}
	defer ln.Close()
	gate := newGate(host, audit.record)
	gate.verifier = verifier
	srv := http.Server{Handler: gate, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 10 * time.Second, WriteTimeout: 30 * time.Second, IdleTimeout: 30 * time.Second, MaxHeaderBytes: 16384, ErrorLog: log.New(io.Discard, "", 0)}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	// PowerShell holds this pipe open. EOF also covers abrupt launcher exit.
	go func() { io.Copy(io.Discard, os.Stdin); cancel() }()
	done := make(chan error, 1)
	go func() { done <- srv.Serve(netutil.LimitListener(ln, 64)); cancel() }()
	defer srv.Close()
	cmd := exec.CommandContext(ctx, cli, "funnel", "--https=443", "http://"+ln.Addr().String())
	cmd.Stdout, cmd.Stderr = os.Stdout, os.Stderr
	fmt.Println("Public access requested. Wait for Tailscale confirmation. Keep this code private.")
	if verifier == nil {
		fmt.Println("Pollux access code:", gate.code)
	} else {
		fmt.Println("Using your fixed Funnel PIN.")
	}
	audit.record("Funnel starting", "-")
	defer audit.record("Funnel stopped", "-")
	err = cmd.Run()
	select {
	case problem := <-done:
		return problem
	default:
	}
	if ctx.Err() != nil {
		return nil
	}
	if err != nil {
		return fmt.Errorf("Tailscale Funnel: %w", err)
	}
	return errors.New("Tailscale Funnel session ended")
}
