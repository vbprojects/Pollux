package winauth

import (
	"bytes"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"golang.org/x/crypto/ssh"
	"math/big"
	"strings"
	"testing"
)

func TestAssertion(t *testing.T) {
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	blob := ssh.Marshal(struct {
		Type, Curve string
		Point       []byte
		RP          string
	}{ssh.KeyAlgoSKECDSA256, "nistp256", elliptic.Marshal(key.Curve, key.X, key.Y), "localhost"})
	keys := []byte(`from="127.0.0.1",restrict,pty,command="echo \"x\""` + " " + ssh.KeyAlgoSKECDSA256 + " " + base64.StdEncoding.EncodeToString(blob) + " relay@localhost\n")
	challenge := []byte("once")
	origin := "http://localhost:8791"
	sign := func(flags byte, cross bool) string {
		client, _ := json.Marshal(map[string]any{"type": "webauthn.get", "origin": origin, "crossOrigin": cross, "challenge": base64.RawURLEncoding.EncodeToString(challenge)})
		rp := sha256.Sum256([]byte("localhost"))
		clientHash := sha256.Sum256(client)
		fields := []byte{flags, 0, 0, 0, 1}
		digest := sha256.Sum256(append(append(rp[:], fields...), clientHash[:]...))
		r, s, err := ecdsa.Sign(rand.Reader, key, digest[:])
		if err != nil {
			t.Fatal(err)
		}
		a, _ := json.Marshal(Assertion{blob, client, ssh.Marshal(struct{ R, S *big.Int }{r, s}), fields})
		return string(a)
	}
	verifiedKeys := bytes.Replace(keys, []byte(" "+ssh.KeyAlgoSKECDSA256), []byte(",verify-required "+ssh.KeyAlgoSKECDSA256), 1)
	withoutKey := func(s string) string {
		var a Assertion
		if err := json.Unmarshal([]byte(s), &a); err != nil {
			t.Fatal(err)
		}
		a.Key = nil
		b, _ := json.Marshal(a)
		return string(b)
	}
	verified := sign(5, false)
	// A non-discoverable credential supplies its public key. Its ID is
	// a client hint only and must never substitute for user verification.
	withID := bytes.Replace(verifiedKeys, []byte("relay@localhost"), []byte("pollux@localhost pollux-id=AQID"), 1)
	if Verify(verified, challenge, origin, withID) != nil || Verify(sign(1, false), challenge, origin, withID) == nil {
		t.Fatal("incorrect verification policy for non-discoverable key")
	}
	if got := Hints(append(bytes.Clone(withID), withID...), origin); got != hintPrefix+"AQID" {
		t.Fatalf("unexpected or duplicate credential hints %q", got)
	}
	for _, invalid := range [][]byte{verifiedKeys, bytes.Replace(withID, []byte(",verify-required"), nil, 1), bytes.Replace(withID, []byte("AQID"), []byte("bad!"), 1), bytes.Replace(withID, []byte("pollux@localhost"), []byte("pollux@other.test"), 1)} {
		if Hints(invalid, origin) != "" {
			t.Fatal("unexpected credential disclosure")
		}
	}
	if Hints(withID, "https://other.test") != "" {
		t.Fatal("wrong RP")
	}
	if ids, err := ParseHints(hintPrefix + "AQID,BA=="); err != nil || len(ids) != 2 {
		t.Fatal("valid ID list rejected")
	}
	for _, bad := range []string{"unknown", hintPrefix, hintPrefix + "AQID,", hintPrefix + "!!!!", hintPrefix + strings.Repeat("AQID,", 16) + "BA==", hintPrefix + strings.Repeat("A", 1368)} {
		if _, err := ParseHints(bad); err == nil {
			t.Fatal("bad credential hint accepted")
		}
	}
	passkeys := bytes.Replace(verifiedKeys, []byte("relay@localhost"), []byte("pollux-passkey@localhost"), 1)
	for _, flags := range []byte{5, 13, 29} {
		assertion := sign(flags, false)
		for _, answer := range []string{assertion, withoutKey(assertion)} {
			if Synced.Verify(answer, challenge, origin, passkeys) != nil {
				t.Fatalf("passkey flags %d rejected", flags)
			}
			if flags != 5 && Verify(answer, challenge, origin, verifiedKeys) == nil {
				t.Fatal("accepted sync without passkey authorization")
			}
		}
	}
	for _, flags := range []byte{1, 9, 17, 21, 25, 28} {
		if Synced.Verify(sign(flags, false), challenge, origin, passkeys) == nil {
			t.Fatalf("invalid passkey flags %d", flags)
		}
	}
	deviceKeys := bytes.Replace(passkeys, []byte("pollux-passkey@"), []byte("pollux-device@"), 1)
	for _, policy := range []Policy{HardwareOnly, DeviceBound, Synced} {
		for _, tc := range []struct {
			keys  []byte
			flags byte
			allow bool
		}{
			{withID, 5, true}, {withID, 13, false}, {deviceKeys, 5, policy != HardwareOnly}, {deviceKeys, 13, false},
			{passkeys, 13, policy == Synced}, {passkeys, 29, policy == Synced}, {passkeys, 5, policy == Synced},
			{deviceKeys, 1, false}, {passkeys, 9, false}, {bytes.Replace(passkeys, []byte("pollux-passkey@localhost"), nil, 1), 5, false},
		} {
			signed := sign(tc.flags, false)
			for _, answer := range []string{signed, withoutKey(signed)} {
				if (policy.Verify(answer, challenge, origin, tc.keys) == nil) != tc.allow {
					t.Fatalf("%s flags=%d want allowed=%v", policy, tc.flags, tc.allow)
				}
			}
		}
	}
	discovered := withoutKey(verified)
	if Verify(discovered, challenge, origin, withID) != nil {
		t.Fatal("fresh non-resident sign-in rejected")
	}
	for _, s := range []string{verified, discovered} {
		if err := Verify(s, challenge, origin, verifiedKeys); err != nil {
			t.Fatal("verified credential rejected", err)
		}
	}
	if Verify(withoutKey(sign(1, false)), challenge, origin, verifiedKeys) == nil ||
		Verify(sign(1, false), challenge, origin, verifiedKeys) == nil ||
		Verify(withoutKey(sign(13, false)), challenge, origin, verifiedKeys) == nil ||
		Verify(discovered, challenge, origin, keys) == nil ||
		Verify(discovered, challenge, origin, nil) == nil ||
		Verify(discovered, challenge, "https://other.test", verifiedKeys) == nil ||
		Verify(discovered, []byte("other"), origin, verifiedKeys) == nil {
		t.Fatal("accepted invalid discoverable sign-in")
	}
	valid := sign(1, false)
	if err := Verify(valid, challenge, origin, keys); err != nil {
		t.Fatal(err)
	}
	if Verify(valid, []byte("different"), origin, keys) == nil || Verify(valid, challenge, "https://localhost", keys) == nil || Verify(valid, challenge, origin, nil) == nil || Verify(sign(0, false), challenge, origin, keys) == nil || Verify(sign(1, true), challenge, origin, keys) == nil {
		t.Fatal("accepted invalid assertion")
	}
}
