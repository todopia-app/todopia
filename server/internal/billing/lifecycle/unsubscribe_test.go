package lifecycle

import (
	"fmt"
	"net/url"
	"strings"
	"testing"

	"github.com/google/uuid"

	"todopia/server/internal/platform/config"
)

func TestToken(t *testing.T) {
	key := []byte("0123456789abcdef0123456789abcdef")
	user := uuid.New()
	tok := Token(key, user)
	got, err := ParseToken(key, tok)
	if err != nil || got != user {
		t.Fatalf("ParseToken = %v, %v; want %v", got, err, user)
	}
	if Token(key, user) != tok {
		t.Error("the token is not stable")
	}
	raw := []byte(tok)
	raw[len(raw)/2] ^= 1 // mid-token: the last character carries unused bits in unpadded base64
	bad := []string{
		"", "x", string(raw),
		Token([]byte("another key, just as long as it.."), user),
		Token(key, uuid.New())[:22] + tok[22:], // another account's id with this one's MAC
		tok + "A", strings.ToUpper(tok),
	}
	for _, b := range bad {
		if _, err := ParseToken(key, b); err != ErrBadToken {
			t.Errorf("ParseToken(%q) = %v, want ErrBadToken", b, err)
		}
	}
	if _, err := ParseToken(nil, tok); err != ErrBadToken {
		t.Errorf("no key: %v, want ErrBadToken", err)
	}
	u, err := url.Parse(UnsubscribeURL("https://todopia.app", key, user))
	if err != nil || u.Path != UnsubscribePath || u.Host != "todopia.app" {
		t.Fatalf("UnsubscribeURL = %v, %v", u, err)
	}
	if got, err := ParseToken(key, u.Query().Get("t")); err != nil || got != user {
		t.Errorf("the link's token = %v, %v", got, err)
	}
}

func TestKeysNotPrinted(t *testing.T) {
	const raw = "0123456789abcdef0123456789abcdef"
	for _, v := range []any{&Unsubscriber{Key: config.SecretKey(raw)}, Unsubscriber{Key: config.SecretKey(raw)}, &Loop{Key: config.SecretKey(raw)}, Loop{Key: config.SecretKey(raw)}} {
		for _, f := range []string{"%v", "%+v", "%#v", "%s"} {
			out := fmt.Sprintf(f, v)
			if strings.Contains(out, raw) || strings.Contains(out, "0x30, 0x31") || strings.Contains(out, "[48 49") {
				t.Errorf("%s of %T shows the key: %s", f, v, out)
			}
		}
	}
}
