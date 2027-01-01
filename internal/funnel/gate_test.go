package funnel

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

const site = "desktop.example.ts.net"

func request(g *gate, path, body, ip, origin, session string) *httptest.ResponseRecorder {
	method := "GET"
	if body != "" {
		method = "POST"
	}
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	r.Host = site
	r.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	r.Header.Set("X-Forwarded-For", ip)
	r.Header.Set("X-Forwarded-Proto", "https")
	r.Header.Set("Origin", origin)
	if path == "/ssh" {
		r.Header.Set("Upgrade", "websocket")
	}
	if session != "" {
		r.AddCookie(&http.Cookie{Name: cookie, Value: session})
	}
	w := httptest.NewRecorder()
	g.ServeHTTP(w, r)
	return w
}

func TestLoginOrigin(t *testing.T) {
	g := newGate(site, func(string, string) {})
	const ip = "192.0.2.6"
	page := request(g, "/", "", ip, "", "")
	if page.Header().Get("Referrer-Policy") != "same-origin" {
		t.Fatal("login form must retain its same-origin POST origin")
	}
	if strings.Contains(page.Body.String(), "action=") {
		t.Fatal("login must retain the current document fragment")
	}
	for _, path := range []string{"/", "/access"} {
		for _, origin := range []string{"null", "", "https://other.example"} {
			if request(g, path, "code="+g.code, ip, origin, "").Code != 403 {
				t.Fatal("accepted invalid origin", origin)
			}
		}
		if request(g, path, "code="+g.code, ip, "https://"+site, "").Code != http.StatusSeeOther {
			t.Fatal("rejected same-origin login")
		}
	}
}

func TestGate(t *testing.T) {
	const ip = "192.0.2.5"
	const origin = "https://" + site
	path := filepath.Join(t.TempDir(), "events")
	audit, err := openAudit(path)
	if err != nil {
		t.Fatal(err)
	}
	defer audit.close()
	g := newGate(site, audit.record)
	calls := 0
	g.next = http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { calls++; w.WriteHeader(204) })
	if w := request(g, "/", "", ip, "", ""); w.Code != 200 || !strings.Contains(w.Body.String(), "Desktop access code") {
		t.Fatal("missing access page")
	}
	for _, tc := range []struct{ path, body, ip, origin, session string }{
		{"/ssh", "", ip, origin, ""},
		{"/access", "code=" + g.code, ip, "https://other.example", ""},
		{"/access", "code=wrong", ip, origin, ""},
		{"/ssh", "", ip, "", g.session},
		{"/app.js", "", ip, origin, ""},
		{"/ssh", "", ip + ", 192.0.2.7", origin, g.session},
	} {
		if w := request(g, tc.path, tc.body, tc.ip, tc.origin, tc.session); w.Code != 403 {
			t.Fatalf("%s: %d", tc.path, w.Code)
		}
	}
	if calls != 0 {
		t.Fatal("unauthorized request reached bridge")
	}
	w := request(g, "/access", "code="+g.code, ip, origin, "")
	if w.Code != 303 {
		t.Fatal(w.Code)
	}
	c := w.Result().Cookies()[0]
	if c.Name != cookie || !c.HttpOnly || !c.Secure || c.SameSite != http.SameSiteStrictMode || c.Value == g.code {
		t.Fatal("unsafe cookie")
	}
	if w := request(g, "/ssh", "", ip, origin, c.Value); w.Code != 204 || calls != 1 {
		t.Fatal("valid session blocked")
	}
	fresh := newGate(site, audit.record)
	fresh.next = g.next
	if w := request(fresh, "/ssh", "", ip, origin, c.Value); w.Code != 403 || calls != 1 {
		t.Fatal("old cookie accepted")
	}
	data, err := os.ReadFile(path)
	if err != nil || !strings.Contains(string(data), "access denied") || strings.Contains(string(data), g.code) || strings.Contains(string(data), c.Value) {
		t.Fatal("invalid audit trail")
	}
}
func TestTemporaryBan(t *testing.T) {
	const origin = "https://" + site
	const ip = "192.0.2.1"
	for _, tc := range []struct {
		path, body string
		limit      int
	}{{"/access", "code=invalid", 4}, {"/ssh", "", 12}, {"/", "", 120}} {
		alerts := 0
		g := newGate(site, func(event, ip string) {
			if strings.HasPrefix(event, "ALERT") {
				alerts++
			}
		})
		now := time.Now()
		g.now = func() time.Time { return now }
		g.next = http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(204) })
		for i := 0; i < tc.limit; i++ {
			if request(g, tc.path, tc.body, ip, origin, g.session).Code == 429 {
				t.Fatal("early ban")
			}
		}
		if request(g, tc.path, tc.body, ip, origin, g.session).Code != 429 || request(g, "/", "", ip, origin, g.session).Code != 429 || alerts != 1 {
			t.Fatalf("ban failed for %s", tc.path)
		}
		if request(g, "/", "", "192.0.2.2", origin, g.session).Code != 204 {
			t.Fatal("unrelated IP blocked")
		}
		now = now.Add(10 * time.Minute)
		if request(g, "/", "", ip, origin, g.session).Code != 204 {
			t.Fatal("ban did not expire")
		}
	}
}

func TestFixedPIN(t *testing.T) {
	const pin = "5917248053"
	const origin = "https://" + site
	const ip = "192.0.2.6"
	for _, bad := range []string{"", "1234", "0123456789", "9999999999", "abcd12345678"} {
		if _, err := NewPIN(bad); err == nil {
			t.Fatal("weak PIN accepted")
		}
	}
	v, err := NewPIN(pin)
	if err != nil {
		t.Fatal(err)
	}
	var old string
	for i := 0; i < 2; i++ {
		g := newGate(site, func(string, string) {})
		g.verifier = v
		page := request(g, "/", "", ip, "", "").Body.String()
		if !strings.Contains(page, "Funnel PIN") || strings.Contains(page, pin) {
			t.Fatal("bad prompt")
		}
		now := time.Now()
		g.now = func() time.Time { return now }
		if request(g, "/access", "code="+g.code, ip, origin, "").Code != 403 {
			t.Fatal("random fallback")
		}
		if request(g, "/access", "code=5917248054", ip, origin, "").Code != 403 {
			t.Fatal("wrong PIN")
		}
		now = now.Add(time.Second)
		w := request(g, "/access", "code="+pin, ip, origin, "")
		if w.Code != 303 {
			t.Fatal(w.Code)
		}
		if old != "" && request(g, "/ssh", "", ip, origin, old).Code != 403 {
			t.Fatal("session survived restart")
		}
		old = w.Result().Cookies()[0].Value
	}
}
