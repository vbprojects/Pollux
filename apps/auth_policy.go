package main

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"strings"

	"golang.org/x/crypto/ssh"
	"relay/internal/winauth"
)

func policyPath() (string, error) {
	if runtime.GOOS == "windows" {
		root := os.Getenv("LOCALAPPDATA")
		if !filepath.IsAbs(root) {
			return "", errors.New("missing LOCALAPPDATA")
		}
		return filepath.Join(root, "Pollux", "Windows", "auth-policy"), nil
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(home, ".local", "share", "pollux", "auth-policy"), nil
}

func readPolicy() (winauth.Policy, error) {
	path, err := policyPath()
	if err != nil {
		return winauth.HardwareOnly, err
	}
	raw, err := os.ReadFile(path)
	if os.IsNotExist(err) {
		return winauth.HardwareOnly, nil
	}
	if err != nil {
		return winauth.HardwareOnly, err
	}
	return winauth.ParsePolicy(strings.TrimSpace(string(raw)))
}

func setPolicy(value string) error {
	policy, err := winauth.ParsePolicy(value)
	if err != nil {
		return err
	}
	path, err := policyPath()
	if err != nil {
		return err
	}
	dir := filepath.Dir(path)
	if err = os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	f, err := os.CreateTemp(dir, ".auth-policy-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	_, err = fmt.Fprintln(f, policy.String())
	closeErr := f.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	return os.Rename(f.Name(), path)
}

// Only the local executable accepts policy changes. The SSH launcher never
// forwards arbitrary CLI arguments.
func authPolicyCommand(args []string) error {
	if len(args) != 2 {
		return errors.New("specify an SSH credential policy or show")
	}
	if args[0] == "auth-policy" && args[1] != "show" {
		if err := setPolicy(args[1]); err != nil {
			return err
		}
	}
	p, err := readPolicy()
	if err != nil {
		return err
	}
	if args[0] == "check-auth" {
		required, err := winauth.ParsePolicy(args[1])
		if err != nil || !p.Allows(required) {
			return errors.New("SSH credential blocked by desktop policy")
		}
		return nil
	}
	fmt.Println("Pollux SSH policy:", p)
	return nil
}

// Cygwin uses ForceCommand, which supersedes authorized_keys commands.
// ExposeAuthInfo contains sshd's record of the public key it authenticated.
func checkSSHKey(path string, info io.Reader) error {
	policy, err := readPolicy()
	if err != nil {
		return err
	}
	data, err := io.ReadAll(io.LimitReader(info, 8192))
	if err != nil {
		return err
	}
	denied := errors.New("SSH credential blocked by desktop policy")
	line, ok := strings.CutPrefix(strings.TrimSpace(string(data)), "publickey ")
	if !ok || len(data) == 8192 || strings.ContainsAny(line, "\r\n") {
		return denied
	}
	used, _, _, _, err := ssh.ParseAuthorizedKey([]byte(line))
	if err != nil || used.Type() != ssh.KeyAlgoSKECDSA256 {
		return denied
	}
	var fields struct {
		Type, Curve string
		Point       []byte
		RP          string
	}
	if ssh.Unmarshal(used.Marshal(), &fields) != nil {
		return denied
	}
	keys, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	for _, entry := range bytes.Split(keys, []byte{'\n'}) {
		k, comment, opts, _, err := ssh.ParseAuthorizedKey(entry)
		if err != nil || !bytes.Equal(k.Marshal(), used.Marshal()) {
			continue
		}
		class, known := winauth.KeyClass(comment, fields.RP)
		if !known || !policy.Allows(class) {
			return denied
		}
		if class != winauth.HardwareOnly && (len(opts) != 5 || opts[4] != "verify-required") {
			return denied
		}
		return nil
	}
	return denied
}
