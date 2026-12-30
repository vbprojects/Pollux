package winauth

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"golang.org/x/crypto/ssh"
	"math/big"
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
	valid := sign(1, false)
	if err := Verify(valid, challenge, origin, keys); err != nil {
		t.Fatal(err)
	}
	if Verify(valid, []byte("different"), origin, keys) == nil || Verify(valid, challenge, "https://localhost", keys) == nil || Verify(valid, challenge, origin, nil) == nil || Verify(sign(0, false), challenge, origin, keys) == nil || Verify(sign(1, true), challenge, origin, keys) == nil {
		t.Fatal("accepted invalid assertion")
	}
}
