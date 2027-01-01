// Package winauth implements the Pollux Windows SSH keyboard-interactive
// exchange. The normal OpenSSH path uses publickey authentication instead.
package winauth

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/url"
	"strings"

	"golang.org/x/crypto/ssh"
)

const Method = "Pollux WebAuthn v1"

func Prefix(pin string) string { return "Pollux Windows SSH v1:" + pin + ":" }

type Assertion struct {
	Key, Client, Blob, Flags []byte
}

var denied = errors.New("security key not authorized")

func eligible(k ssh.PublicKey, opts []string, rp string) bool {
	if k.Type() != ssh.KeyAlgoSKECDSA256 || !(len(opts) == 4 || len(opts) == 5 && opts[4] == "verify-required") ||
		opts[0] != `from="127.0.0.1"` || opts[1] != "restrict" || opts[2] != "pty" || !strings.HasPrefix(opts[3], `command="`) {
		return false
	}
	var fields struct {
		Type, Curve string
		Point       []byte
		RP          string
	}
	return ssh.Unmarshal(k.Marshal(), &fields) == nil && fields.RP == rp
}

func Verify(answer string, challenge []byte, origin string, keys []byte) error {
	return HardwareOnly.Verify(answer, challenge, origin, keys)
}

func (policy Policy) Verify(answer string, challenge []byte, origin string, keys []byte) error {
	var a Assertion
	if len(answer) > 16384 || json.Unmarshal([]byte(answer), &a) != nil || len(a.Flags) != 5 || a.Flags[0]&1 == 0 || a.Flags[0]&0xc0 != 0 {
		return denied
	}
	site, err := url.Parse(origin)
	if err != nil || site.Hostname() == "" {
		return denied
	}
	var client struct {
		Type, Origin, Challenge string
		CrossOrigin             bool
		TopOrigin               string
	}
	if json.Unmarshal(a.Client, &client) != nil || client.Type != "webauthn.get" || client.Origin != origin || client.CrossOrigin || client.TopOrigin != "" || client.Challenge != base64.RawURLEncoding.EncodeToString(challenge) {
		return denied
	}

	// A fresh browser can sign without supplying the public key.
	// Only try keys explicitly enrolled with verify-required and enforce UV
	// even when a known browser supplies the public blob. Legacy credentials
	// still require an exact key match. Never execute commands from the file.
	discover := len(a.Key) == 0
	// Backup state (BS) is valid only for backup-eligible (BE) credentials.
	verified := a.Flags[0]&4 != 0
	backupEligible := a.Flags[0]&8 != 0
	if (discover && !verified) || (!backupEligible && a.Flags[0]&16 != 0) {
		return denied
	}
	for _, line := range bytes.Split(keys, []byte{'\n'}) {
		k, comment, opts, _, err := ssh.ParseAuthorizedKey(line)
		if err != nil || !eligible(k, opts, site.Hostname()) || (!discover && !bytes.Equal(k.Marshal(), a.Key)) {
			continue
		}
		requireUV := len(opts) == 5
		class, known := KeyClass(comment, site.Hostname())
		if !known || !policy.Allows(class) || (backupEligible && class != Synced) {
			continue
		}
		if ((discover || class != HardwareOnly) && !requireUV) || (requireUV && !verified) {
			continue
		}
		// x/crypto verifies the RP digest, presence bit, counter and ES256
		// signature against SHA256(clientDataJSON). No authenticator extensions.
		if k.Verify(a.Client, &ssh.Signature{Format: k.Type(), Blob: a.Blob, Rest: a.Flags}) == nil {
			return nil
		}
	}
	return denied
}
