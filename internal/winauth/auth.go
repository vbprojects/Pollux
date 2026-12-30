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

func Verify(answer string, challenge []byte, origin string, keys []byte) error {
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

	// Only look up exact registered SK blobs in our dedicated per-user file.
	// No commands from the key file are run. Dispatch is fixed in the server.
	for _, line := range bytes.Split(keys, []byte{'\n'}) {
		k, _, opts, _, err := ssh.ParseAuthorizedKey(line)
		if err != nil || k.Type() != ssh.KeyAlgoSKECDSA256 || !bytes.Equal(k.Marshal(), a.Key) {
			continue
		}
		if len(opts) != 4 || opts[0] != `from="127.0.0.1"` || opts[1] != "restrict" || opts[2] != "pty" || !strings.HasPrefix(opts[3], `command="`) {
			continue
		}
		var fields struct {
			Type, Curve string
			Point       []byte
			RP          string
		}
		if ssh.Unmarshal(k.Marshal(), &fields) != nil || fields.RP != site.Hostname() {
			return denied
		}
		// x/crypto verifies the RP digest, presence bit, counter and ES256
		// signature against SHA256(clientDataJSON). No authenticator extensions.
		return k.Verify(a.Client, &ssh.Signature{Format: k.Type(), Blob: a.Blob, Rest: a.Flags})
	}
	return denied
}
