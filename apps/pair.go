package main

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"regexp"
	"relay/internal/winauth"
	"strings"

	"github.com/skip2/go-qrcode"
	"golang.org/x/crypto/ssh"
)

// OpenSSH needs the public blob before the hardware key is asked to sign.
// Never include authorized_keys options, commands or unrelated accounts.
type pairingCredential struct {
	public, id string
	class      winauth.Policy
}

func pairingKey(data []byte, rp string) pairingCredential {
	var selected pairingCredential
	for _, line := range bytes.Split(data, []byte{'\n'}) {
		key, comment, opts, _, err := ssh.ParseAuthorizedKey(line)
		id := winauth.CredentialID(comment, rp)
		class, known := winauth.KeyClass(comment, rp)
		if err != nil || key.Type() != ssh.KeyAlgoSKECDSA256 || (!known || comment == "relay@"+rp) || len(opts) != 5 || opts[4] != "verify-required" {
			continue
		}
		var fields struct {
			Type, Curve string
			Point       []byte
			RP          string
		}
		if ssh.Unmarshal(key.Marshal(), &fields) != nil || fields.RP != rp {
			continue
		}
		blob := base64.StdEncoding.EncodeToString(key.Marshal())
		candidate := pairingCredential{blob, id, class}
		if selected.public != "" && selected != candidate {
			return pairingCredential{}
		}
		selected = candidate
	}
	return selected
}

var dnsLabel = regexp.MustCompile(`^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$`)

// Fragments keep public pairing details out of HTTP requests and proxy logs.
func pairingLink(host string, pages bool, payload []byte) (string, error) {
	if len(host) > 253 {
		return "", errors.New("invalid pairing hostname")
	}
	for _, label := range strings.Split(host, ".") {
		if !dnsLabel.MatchString(label) {
			return "", errors.New("invalid pairing hostname")
		}
	}
	base := "https://" + host + "/"
	if host == "localhost" {
		base = "http://localhost:8791/"
	} else if pages {
		base = "https://vbprojects.github.io/Pollux/"
	}
	return base + "#pollux-v1=" + base64.RawURLEncoding.EncodeToString(payload), nil
}

func pair(host, user, pin string, credential pairingCredential, pages bool) error {
	digest, err := base64.RawStdEncoding.DecodeString(strings.TrimPrefix(pin, "SHA256:"))
	if !strings.HasPrefix(pin, "SHA256:") || err != nil || len(digest) != 32 || host == "" || user == "" {
		return errors.New("invalid desktop identity")
	}
	details := map[string]string{"host": host, "user": user, "pin": pin}
	if credential.public != "" {
		details["public"] = credential.public
	}
	if credential.class == winauth.DeviceBound {
		details["passkey"] = "device"
	} else if credential.class == winauth.Synced {
		details["passkey"] = "1"
	}
	if credential.id != "" {
		details["id"] = credential.id
	}
	payload, err := json.Marshal(details)
	if err != nil {
		return err
	}
	link, err := pairingLink(host, pages, payload)
	if err != nil {
		return err
	}
	code, err := qrcode.New(link, qrcode.Medium)
	if (err != nil || len(payload) > 2038) && credential.public != "" {
		// Oversized IDs cannot fit a reliable QR. Keep desktop pairing available.
		return pair(host, user, pin, pairingCredential{}, pages)
	}
	if err != nil {
		return err
	}
	png, err := code.PNG(640)
	if err != nil {
		return err
	}
	file, err := os.CreateTemp("", "pollux-pair-*.png")
	if err != nil {
		return err
	}
	_, err = file.Write(png)
	closeErr := file.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	fmt.Println(file.Name())
	return nil
}
