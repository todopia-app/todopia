package mailtoken

import (
	"strings"
	"testing"

	"github.com/google/uuid"

	"todopia/server/internal/platform/config"
)

var testKey = config.SecretKey("0123456789abcdef0123456789abcdef")

func TestTokenRoundTrip(t *testing.T) {
	user := uuid.New()
	tok := Token(testKey, "weekly", user)
	got, err := Parse(testKey, "weekly", tok)
	if err != nil || got != user {
		t.Fatalf("Parse = %v, %v; want %v", got, err, user)
	}
	if Token(testKey, "weekly", user) != tok {
		t.Error("the token is not stable")
	}
	if _, err := Parse(nil, "weekly", tok); err != ErrBadToken {
		t.Errorf("no key: %v, want ErrBadToken", err)
	}
}

func TestTokenDomainsDiffer(t *testing.T) {
	user := uuid.New()
	tok := Token(testKey, "lifecycle", user)
	if _, err := Parse(testKey, "weekly", tok); err != ErrBadToken {
		t.Errorf("a lifecycle token under domain weekly: %v, want ErrBadToken", err)
	}
	if _, err := Parse(testKey, "lifecycle", tok); err != nil {
		t.Errorf("same domain: %v", err)
	}
}

func TestTokenTampered(t *testing.T) {
	user := uuid.New()
	tok := Token(testKey, "weekly", user)
	raw := []byte(tok)
	raw[len(raw)/2] ^= 1
	bad := []string{
		"", "x", string(raw),
		Token(config.SecretKey("another key, just as long as it.."), "weekly", user),
		Token(testKey, "weekly", uuid.New())[:22] + tok[22:],
		tok + "A", strings.ToUpper(tok),
	}
	for _, b := range bad {
		if _, err := Parse(testKey, "weekly", b); err != ErrBadToken {
			t.Errorf("Parse(%q) = %v, want ErrBadToken", b, err)
		}
	}
}
