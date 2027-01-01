package main

import (
	"os"
	"path/filepath"
	"testing"

	"relay/internal/winauth"
)

func TestAuthPolicy(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("LOCALAPPDATA", home)
	path, err := policyPath()
	if err != nil || !filepath.IsLocal(mustRel(t, home, path)) {
		t.Fatal(path, err)
	}
	if p, err := readPolicy(); err != nil || p != winauth.HardwareOnly {
		t.Fatal(p, err)
	}
	for _, p := range []winauth.Policy{winauth.DeviceBound, winauth.Synced, winauth.HardwareOnly} {
		if err := setPolicy(p.String()); err != nil {
			t.Fatal(err)
		}
		if err := setPolicy("unknown"); err == nil {
			t.Fatal("invalid mode accepted")
		}
		if got, err := readPolicy(); err != nil || got != p {
			t.Fatal(got, err)
		}
		for _, required := range []winauth.Policy{winauth.HardwareOnly, winauth.DeviceBound, winauth.Synced} {
			if (authPolicyCommand([]string{"check-auth", required.String()}) == nil) != (p >= required) {
				t.Fatal(p, required)
			}
		}
	}
	if err := os.WriteFile(path, []byte("invalid"), 0600); err != nil {
		t.Fatal(err)
	}
	if authPolicyCommand([]string{"check-auth", "device-bound"}) == nil {
		t.Fatal("invalid policy allowed passkey")
	}
	if _, err := handle(request{Action: "auth-policy", Target: "synced"}); err == nil {
		t.Fatal("policy exposed via launcher")
	}
}

func mustRel(t *testing.T, base, path string) string {
	t.Helper()
	rel, err := filepath.Rel(base, path)
	if err != nil {
		t.Fatal(err)
	}
	return rel
}
