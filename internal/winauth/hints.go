package winauth

import (
	"bytes"
	"encoding/base64"
	"net/url"
	"strings"

	"golang.org/x/crypto/ssh"
)

// The optional keyboard-interactive instruction selects credentials only.
// It is sent before client authentication, so never include key lines or commands.
const hintPrefix = "pollux-ids-v1:"
const maxHints = 16
const maxEncodedID = 1364 // 1023 bytes, base64 encoded

func validID(s string) bool {
	if len(s) == 0 || len(s) > maxEncodedID {
		return false
	}
	b, err := base64.StdEncoding.Strict().DecodeString(s)
	return err == nil && base64.StdEncoding.EncodeToString(b) == s
}

func CredentialID(comment, rp string) string {
	id, ok := strings.CutPrefix(comment, "pollux@"+rp+" pollux-id=")
	if !ok || !validID(id) {
		return ""
	}
	return id
}

func Hints(keys []byte, origin string) string {
	site, err := url.Parse(origin)
	if err != nil || site.Hostname() == "" {
		return ""
	}
	rp := site.Hostname()
	var ids []string
	seen := map[string]bool{}
	for _, line := range bytes.Split(keys, []byte{'\n'}) {
		key, comment, opts, _, err := ssh.ParseAuthorizedKey(line)
		if err != nil || !eligible(key, opts, rp) || len(opts) != 5 {
			continue
		}
		id := CredentialID(comment, rp)
		if id == "" || seen[id] {
			continue
		}
		ids = append(ids, id)
		seen[id] = true
		if len(ids) == maxHints {
			break
		}
	}
	if len(ids) == 0 {
		return ""
	}
	return hintPrefix + strings.Join(ids, ",")
}

func ParseHints(instruction string) ([]string, error) {
	if instruction == "" {
		return nil, nil
	}
	raw, ok := strings.CutPrefix(instruction, hintPrefix)
	if !ok || len(raw) > maxHints*(maxEncodedID+1) {
		return nil, denied
	}
	ids := strings.SplitN(raw, ",", maxHints+1)
	if len(ids) > maxHints {
		return nil, denied
	}
	for _, id := range ids {
		if !validID(id) {
			return nil, denied
		}
	}
	return ids, nil
}
