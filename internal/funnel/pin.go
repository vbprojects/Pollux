package funnel

import (
	"crypto/pbkdf2"
	"crypto/sha256"
	"crypto/subtle"
	"errors"
	"net/netip"
	"strings"
	"time"
)

const saltSize = 16
const verifierSize = saltSize + sha256.Size

func validPIN(pin string) bool {
	if len(pin) < 10 || len(pin) > 32 {
		return false
	}
	for _, digit := range pin {
		if digit < '0' || digit > '9' {
			return false
		}
	}
	return !strings.Contains(strings.Repeat("0123456789", 5), pin) &&
		!strings.Contains(strings.Repeat("9876543210", 5), pin) && strings.Trim(pin, pin[:1]) != ""
}

func derive(pin string, salt []byte) []byte {
	key, err := pbkdf2.Key(sha256.New, pin, salt, 600000, sha256.Size)
	if err != nil {
		panic(err)
	} // Fixed valid parameters.
	return key
}

func NewPIN(pin string) ([]byte, error) {
	if !validPIN(pin) {
		return nil, errors.New("choose 10 to 32 digits, avoiding sequential or repeated digits")
	}
	salt := randomBytes(saltSize)
	return append(salt, derive(pin, salt)...), nil
}

// Limit work before performing the password hash, including across source IPs.
func (g *gate) verifyPIN(ip netip.Addr, pin string) bool {
	if !validPIN(pin) {
		return false
	}
	g.mu.Lock()
	now := g.now()
	c := g.clients[ip]
	if now.Before(g.nextPIN) || (c != nil && now.Before(c.until)) {
		g.mu.Unlock()
		return false
	}
	g.nextPIN = now.Add(500 * time.Millisecond)
	g.mu.Unlock()
	return subtle.ConstantTimeCompare(derive(pin, g.verifier[:saltSize]), g.verifier[saltSize:]) == 1
}
