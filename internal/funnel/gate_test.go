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
