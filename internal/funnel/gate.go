// Package funnel protects the loopback Lean bridge behind Tailscale Funnel.
// Only Tailscale's HTTPS proxy should point to this listener.
package funnel

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/base32"
	"io"
	"net/http"
	"net/http/httputil"
	"net/netip"
	"net/url"
	"strings"
	"sync"
	"time"
)

const cookie = "__Host-PolluxAccess"

// Submit to the current document so the browser retains the pairing fragment
// across the 303 redirect. The fragment never reaches the access gate.
const login = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Pollux access</title><style>body{background:linear-gradient(130deg,#23464b,#161f29);color:#edf6f8;font:16px system-ui;margin:0;display:grid;min-height:100dvh;place-items:center}form{max-width:24rem;margin:1rem;padding:1.6rem;background:#14232da8;border:1px solid #def4ff36;border-radius:22px}input,button{display:block;box-sizing:border-box;width:100%;padding:.9rem;border-radius:12px;border:1px solid #def4ff36;background:#121c24;color:inherit;font:inherit;margin:.6rem 0 1rem}button{background:#b0f599;color:#122418;font-weight:600}p{color:#b5cbd4}</style>
<form method="post" autocomplete="off"><h1>Pollux</h1><p>Enter the current access code from the Windows console. You will still need your security key to sign in.</p>
<label>Desktop access code<input name="code" type="password" required maxlength="32" autocomplete="off" autocapitalize="none" spellcheck="false"></label><button>Continue</button></form></html>`

type client struct {
	reset, until                time.Time
	requests, attempts, sockets int
}

type gate struct {
	host, code, session string
	verifier            []byte
	nextPIN             time.Time
	next                http.Handler
	audit               func(string, string)
	now                 func() time.Time
	mu                  sync.Mutex
	clients             map[netip.Addr]*client
	sweep               time.Time
}

func newGate(host string, audit func(string, string)) *gate {
	target := &url.URL{Scheme: "http", Host: "127.0.0.1:8791"}
	proxy := &httputil.ReverseProxy{
		Rewrite: func(r *httputil.ProxyRequest) {
			r.SetURL(target)
			r.Out.Host = host
			// Do not forward credentials, proxy headers or client-controlled hop headers.
			r.Out.Header = make(http.Header)
			if r.In.URL.Path == "/ssh" {
				r.Out.Header.Set("Connection", "Upgrade")
				r.Out.Header.Set("Upgrade", "websocket")
				for _, key := range []string{"Origin", "Sec-WebSocket-Key", "Sec-WebSocket-Version"} {
					for _, value := range r.In.Header.Values(key) {
						r.Out.Header.Add(key, value)
					}
				}
			}
		},
		Transport: &http.Transport{DisableKeepAlives: true, DisableCompression: true, ResponseHeaderTimeout: 10 * time.Second},
	}
	return &gate{host: host, code: base32.StdEncoding.EncodeToString(randomBytes(10)), session: rand.Text(), next: proxy, audit: audit, now: time.Now, clients: make(map[netip.Addr]*client)}
}
func randomBytes(n int) []byte { b := make([]byte, n); rand.Read(b); return b }

// A fixed-size table prevents unbounded growth. Full tables fail closed.
func (g *gate) allow(ip netip.Addr, failed, accepted, socket bool) (bool, bool) {
	g.mu.Lock()
	defer g.mu.Unlock()
	now := g.now()
	if !now.Before(g.sweep) {
		for addr, c := range g.clients {
			if !now.Before(c.reset) && !now.Before(c.until) {
				delete(g.clients, addr)
			}
		}
		g.sweep = now.Add(time.Minute)
	}
	c := g.clients[ip]
	if c == nil {
		if len(g.clients) >= 4096 {
			return false, false
		}
		c = &client{}
		g.clients[ip] = c
	}
	if now.Before(c.until) {
		return false, false
	}
	if !now.Before(c.reset) {
		*c = client{reset: now.Add(time.Minute)}
	}
	c.requests++
	if failed {
		c.attempts++
	}
	if accepted {
		c.attempts = 0
	}
	if socket {
		c.sockets++
	}
	if c.attempts >= 5 || c.requests > 120 || c.sockets > 12 {
		c.until = now.Add(10 * time.Minute)
		return false, true
	}
	return true, false
}

func (g *gate) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Referrer-Policy", "no-referrer")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	// Tailscale rewrites these headers. Never accept an arbitrary proxy chain.
	ip, err := netip.ParseAddr(r.Header.Get("X-Forwarded-For"))
	if err != nil || ip.Zone() != "" || len(r.Header.Values("X-Forwarded-For")) != 1 || r.Header.Get("X-Forwarded-Proto") != "https" || r.Host != g.host {
		http.Error(w, "Invalid proxy request", 403)
		return
	}
	ip = ip.Unmap()
	origin := len(r.Header.Values("Origin")) == 1 && r.Header.Get("Origin") == "https://"+g.host
	c, _ := r.Cookie(cookie)
	authorized := c != nil && subtle.ConstantTimeCompare([]byte(c.Value), []byte(g.session)) == 1
	socket := r.URL.Path == "/ssh"
	submit := r.Method == "POST" && (r.RequestURI == "/" || r.RequestURI == "/access")
	accepted := false
	if submit && origin && r.Header.Get("Content-Type") == "application/x-www-form-urlencoded" {
		r.Body = http.MaxBytesReader(w, r.Body, 256)
		if r.ParseForm() == nil && len(r.PostForm["code"]) == 1 {
			code := strings.ToUpper(strings.TrimSpace(r.PostForm.Get("code")))
			if g.verifier != nil {
				accepted = g.verifyPIN(ip, code)
			} else {
				accepted = subtle.ConstantTimeCompare([]byte(code), []byte(g.code)) == 1
			}
		}
	}
	failed := (submit && !accepted) || (socket && (!authorized || !origin))
	allowed, alert := g.allow(ip, failed, accepted, socket)
	if alert {
		g.audit("ALERT temporary ban", ip.String())
	}
	if !allowed {
		http.Error(w, "Rate limit reached. Try again later.", 429)
		return
	}
	if failed {
		g.audit("access denied", ip.String())
	}
	if submit {
		if !accepted {
			http.Error(w, "Access denied. Go back and check the desktop code.", 403)
			return
		}
		g.audit("access granted", ip.String())
		http.SetCookie(w, &http.Cookie{Name: cookie, Value: g.session, Path: "/", Secure: true, HttpOnly: true, SameSite: http.SameSiteStrictMode})
		http.Redirect(w, r, "/", http.StatusSeeOther)
		return
	}
	if r.Method != "GET" || r.ContentLength != 0 || len(r.TransferEncoding) != 0 || r.RequestURI != r.URL.Path {
		http.Error(w, "Invalid request", 400)
		return
	}
	if !authorized {
		if r.URL.Path != "/" {
			http.Error(w, "Open the Pollux home page to unlock access.", 403)
			return
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'")
		// no-referrer can cause form POSTs to carry Origin: null.
		w.Header().Set("Referrer-Policy", "same-origin")
		page := login
		if g.verifier != nil {
			page = strings.NewReplacer("the current access code from the Windows console", "your fixed Funnel PIN", "Desktop access code", "Funnel PIN", `name="code"`, `name="code" inputmode="numeric"`).Replace(page)
		}
		io.WriteString(w, page)
		return
	}
	if socket {
		if !origin || !strings.EqualFold(r.Header.Get("Upgrade"), "websocket") {
			http.Error(w, "Invalid WebSocket request", 403)
			return
		}
		g.audit("SSH tunnel requested", ip.String())
		defer g.audit("SSH tunnel closed", ip.String())
	}
	g.next.ServeHTTP(w, r)
}
