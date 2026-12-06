package device_test

import (
	"crypto/ecdh"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"strings"
	"testing"

	"todopia/server/internal/notify/device"
)

func TestValidEndpoint(t *testing.T) {
	ok := []string{
		"https://fcm.googleapis.com/fcm/send/x",
		"https://updates.push.services.mozilla.com/wpush/v2/x",
		"https://web.push.apple.com/x",
		"https://db5p.notify.windows.com/w/?token=x",
		"https://fcm.googleapis.com:443/x",
	}
	ok = append(ok, "https://A.B-1.notify.windows.com/x")
	for _, u := range ok {
		if !device.ValidEndpoint(u) {
			t.Errorf("ValidEndpoint(%q) = false", u)
		}
	}
	bad := []string{
		"http://fcm.googleapis.com/x",
		"https://fcm.googleapis.com:8443/x",
		"https://u:p@fcm.googleapis.com/x",
		"https://fcm.googleapis.com.evil.com/x",
		"https://notify.windows.com/x",
		"https://evil.com/x",
		"https://evil.com/?h=fcm.googleapis.com",
		"https://%C3%A9.notify.windows.com/",
		"https://evil%E3%80%82com.notify.windows.com/",
		"https://.notify.windows.com/",
		"https://a..notify.windows.com/",
		"",
		"https://fcm.googleapis.com/" + strings.Repeat("a", 1025-len("https://fcm.googleapis.com/")),
	}
	for _, u := range bad {
		if device.ValidEndpoint(u) {
			t.Errorf("ValidEndpoint(%q) = true", u)
		}
	}
	if !device.ValidEndpoint("https://fcm.googleapis.com/" + strings.Repeat("a", 1024-len("https://fcm.googleapis.com/"))) {
		t.Error("a 1 024-byte endpoint is refused")
	}
}

func b64(b []byte) string { return base64.RawURLEncoding.EncodeToString(b) }

func point(t *testing.T) []byte {
	t.Helper()
	k, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	return k.PublicKey().Bytes()
}

func TestParseKeys(t *testing.T) {
	p := point(t)
	secret := make([]byte, 16)
	good := device.Input{Endpoint: "https://fcm.googleapis.com/x", P256dh: b64(p), Auth: b64(secret)}
	if _, _, err := device.ParseKeys(good); err != nil {
		t.Fatalf("good keys: %v", err)
	}
	padded := good
	padded.P256dh = base64.URLEncoding.EncodeToString(p)
	padded.Auth = base64.URLEncoding.EncodeToString(secret)
	if _, _, err := device.ParseKeys(padded); err != nil {
		t.Fatalf("padded keys: %v", err)
	}
	offCurve := append([]byte{0x04}, make([]byte, 64)...) // (0, 0) is not on P-256
	for name, in := range map[string]device.Input{
		"p256dh 64 bytes": {P256dh: b64(p[:64]), Auth: good.Auth},
		"auth 15 bytes":   {P256dh: good.P256dh, Auth: b64(secret[:15])},
		"bad base64":      {P256dh: "!!!", Auth: good.Auth},
		"std alphabet":    {P256dh: strings.NewReplacer("-", "+", "_", "/").Replace(base64.RawURLEncoding.EncodeToString([]byte{0xfb, 0xff, 0xfe})) + b64(p[3:]), Auth: good.Auth},
		"off curve":       {P256dh: b64(offCurve), Auth: good.Auth},
		"empty":           {},
	} {
		if _, _, err := device.ParseKeys(in); !errors.Is(err, device.ErrBadSubscription) {
			t.Errorf("%s: err = %v, want ErrBadSubscription", name, err)
		}
	}
}

func TestCutUserAgent(t *testing.T) {
	s := strings.Repeat("é", 200) // 400 bytes
	if got := device.CutUserAgent(s); len(got) != 256 || !strings.HasPrefix(s, got) {
		t.Fatalf("len %d", len(got))
	}
	s = "a" + strings.Repeat("é", 200) // the 256th byte splits a rune
	if got := device.CutUserAgent(s); len(got) != 255 {
		t.Fatalf("len %d, want 255", len(got))
	}
	if got := device.CutUserAgent("a\x00b"); got != "ab" {
		t.Fatalf("NUL kept: %q", got)
	}
	if device.CutUserAgent("Chrome") != "Chrome" {
		t.Fatal("a short agent changed")
	}
}
