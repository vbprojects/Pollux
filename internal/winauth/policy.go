package winauth

import "errors"

// Policy is also the minimum policy required by an enrolled credential.
// The zero value is intentionally the most restrictive.
type Policy uint8

const (
	HardwareOnly Policy = iota
	DeviceBound
	Synced
)

func ParsePolicy(name string) (Policy, error) {
	switch name {
	case "hardware-only":
		return HardwareOnly, nil
	case "device-bound":
		return DeviceBound, nil
	case "synced":
		return Synced, nil
	default:
		return HardwareOnly, errors.New("expected hardware-only, device-bound or synced")
	}
}

func (p Policy) String() string {
	switch p {
	case HardwareOnly:
		return "hardware-only"
	case DeviceBound:
		return "device-bound"
	case Synced:
		return "synced"
	default:
		return "invalid"
	}
}

func (p Policy) Allows(required Policy) bool { return p <= Synced && required <= p }

// The authenticator attachment is not signed. Only trust the classification
// on the public line the operator installed, never a client-supplied label.
func KeyClass(comment, rp string) (Policy, bool) {
	switch comment {
	case "pollux@" + rp, "relay@" + rp:
		return HardwareOnly, true
	case "pollux-device@" + rp:
		return DeviceBound, true
	case "pollux-passkey@" + rp:
		return Synced, true
	}
	return HardwareOnly, CredentialID(comment, rp) != ""
}
