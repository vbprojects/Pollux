package main

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"relay/internal/winauth"
	"strings"

	"github.com/skip2/go-qrcode"
	"golang.org/x/crypto/ssh"
)

// OpenSSH needs the public blob before the hardware key is asked to sign.
// Never include authorized_keys options, commands or unrelated accounts.
type pairingCredential struct{ public, id string }

func pairingKey(data []byte, rp string) pairingCredential {
	var selected pairingCredential
	for _, line := range bytes.Split(data, []byte{'\n'}) {
		key, comment, opts, _, err := ssh.ParseAuthorizedKey(line)
		id := winauth.CredentialID(comment, rp)
		if err != nil || key.Type() != ssh.KeyAlgoSKECDSA256 || (comment != "pollux@"+rp && id == "") || len(opts) != 5 || opts[4] != "verify-required" {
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
		candidate := pairingCredential{blob, id}
		if selected.public != "" && selected != candidate {
			return pairingCredential{}
		}
		selected = candidate
	}
	return selected
}

// Pairing transfers public connection details only. No URLs, commands or secrets.
func pair(host, user, pin string, credential pairingCredential) error {
	digest, err := base64.RawStdEncoding.DecodeString(strings.TrimPrefix(pin, "SHA256:"))
	if !strings.HasPrefix(pin, "SHA256:") || err != nil || len(digest) != 32 || host == "" || user == "" {
		return errors.New("invalid desktop identity")
	}
	details := map[string]string{"host": host, "user": user, "pin": pin}
	if credential.public != "" {
		details["public"] = credential.public
	}
	if credential.id != "" {
		details["id"] = credential.id
	}
	payload, err := json.Marshal(details)
	if err != nil {
		return err
	}
	code, err := qrcode.New("pollux:v1:"+string(payload), qrcode.Medium)
	if err != nil && credential.id != "" {
		// Oversized IDs cannot fit a reliable QR. Keep desktop pairing available.
		return pair(host, user, pin, pairingCredential{})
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
