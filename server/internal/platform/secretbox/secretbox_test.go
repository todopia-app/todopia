package secretbox

import (
	"bytes"
	"errors"
	"testing"
)

func key(b byte) []byte { return bytes.Repeat([]byte{b}, 32) }

func TestSealOpenRoundTrip(t *testing.T) {
	b, err := New(map[string][]byte{"k1": key(1)}, "k1")
	if err != nil {
		t.Fatal(err)
	}
	sealed, id, err := b.Seal([]byte("1//refresh-token"), []byte("account-1"))
	if err != nil || id != "k1" {
		t.Fatalf("seal: %v %q", err, id)
	}
	if bytes.Contains(sealed, []byte("refresh")) {
		t.Fatal("the plain text shows in the sealed bytes")
	}
	again, _, _ := b.Seal([]byte("1//refresh-token"), []byte("account-1"))
	if bytes.Equal(sealed, again) {
		t.Fatal("two seals of one value are equal (no fresh nonce)")
	}
	plain, err := b.Open(sealed, id, []byte("account-1"))
	if err != nil || string(plain) != "1//refresh-token" {
		t.Fatalf("open: %q %v", plain, err)
	}
}

func TestOpenWrongKeyID(t *testing.T) {
	b, _ := New(map[string][]byte{"k1": key(1)}, "k1")
	sealed, _, _ := b.Seal([]byte("x"), nil)
	if _, err := b.Open(sealed, "k9", nil); !errors.Is(err, ErrUnknownKey) {
		t.Fatalf("err = %v, want ErrUnknownKey", err)
	}
}

func TestOpenTampered(t *testing.T) {
	b, _ := New(map[string][]byte{"k1": key(1)}, "k1")
	sealed, id, _ := b.Seal([]byte("x"), []byte("account-1"))
	bad := bytes.Clone(sealed)
	bad[len(bad)-1] ^= 1
	if _, err := b.Open(bad, id, []byte("account-1")); !errors.Is(err, ErrOpen) {
		t.Fatalf("tampered: err = %v, want ErrOpen", err)
	}
	// Moved to another row: the associated data differs.
	if _, err := b.Open(sealed, id, []byte("account-2")); !errors.Is(err, ErrOpen) {
		t.Fatalf("other row: err = %v, want ErrOpen", err)
	}
	if _, err := b.Open(sealed[:5], id, []byte("account-1")); !errors.Is(err, ErrOpen) {
		t.Fatalf("short: err = %v, want ErrOpen", err)
	}
}

func TestRotation(t *testing.T) {
	old, _ := New(map[string][]byte{"k1": key(1)}, "k1")
	sealed, id, _ := old.Seal([]byte("token"), nil)
	b, err := New(map[string][]byte{"k1": key(1), "k2": key(2)}, "k2")
	if err != nil {
		t.Fatal(err)
	}
	if plain, err := b.Open(sealed, id, nil); err != nil || string(plain) != "token" {
		t.Fatalf("open after rotation: %q %v", plain, err)
	}
	if _, id2, _ := b.Seal([]byte("token"), nil); id2 != "k2" {
		t.Fatalf("seals with %q, want the current k2", id2)
	}
}

func TestNewRefusesBadKeys(t *testing.T) {
	for name, c := range map[string]struct {
		keys    map[string][]byte
		current string
	}{
		"short key":       {map[string][]byte{"k1": key(1)[:16]}, "k1"},
		"current missing": {map[string][]byte{"k1": key(1)}, "k2"},
		"no keys":         {map[string][]byte{}, ""},
		"bad id":          {map[string][]byte{"k 1": key(1)}, "k 1"},
	} {
		if _, err := New(c.keys, c.current); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
}
