package main

import (
	"encoding/base64"
	"testing"
)

func TestPairingLink(t *testing.T) {
	payload := []byte(`{"user":"Zoë"}`)
	for _, tc := range []struct {
		host  string
		pages bool
		base  string
	}{
		{"work.example.ts.net", false, "https://work.example.ts.net/"},
		{"localhost", false, "http://localhost:8791/"},
		{"work.example.ts.net", true, "https://vbprojects.github.io/Pollux/"},
	} {
		link, err := pairingLink(tc.host, tc.pages, payload)
		if err != nil || link != tc.base+"#pollux-v1="+base64.RawURLEncoding.EncodeToString(payload) {
			t.Errorf("%q: %s %v", tc.host, link, err)
		}
	}
	for _, bad := range []string{"", "a..b", "example.org@other.example", "example.org/#x", "https://work.example", "host:8080"} {
		if _, err := pairingLink(bad, false, payload); err == nil {
			t.Errorf("accepted %q", bad)
		}
	}
}
