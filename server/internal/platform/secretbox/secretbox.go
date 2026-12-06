// Package secretbox seals small secrets for storage (ADR 0045: a calendar account's refresh token)
// with AES-256-GCM under named keys, so a key can be rotated: new seals use the current key, opens
// use the key the value was sealed with. The associated data binds a sealed value to its row, so a
// value copied into another row does not open.
package secretbox

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"errors"
	"fmt"
	"regexp"
)

// KeySize is a key's length in bytes (AES-256).
const KeySize = 32

var (
	// ErrUnknownKey: the value was sealed with a key this box does not hold.
	ErrUnknownKey = errors.New("secretbox: unknown key id")
	// ErrOpen: the value is damaged, not sealed by this key, or bound to other associated data.
	ErrOpen = errors.New("secretbox: cannot open the sealed value")
)

var keyID = regexp.MustCompile(`^[a-z0-9_-]{1,32}$`)

// Box holds the named keys and the current one.
type Box struct {
	aeads   map[string]cipher.AEAD
	current string
}

// New returns a box over keys (id → 32-byte key) sealing with current. Ids are 1-32 characters of
// a-z, 0-9, _ and -.
func New(keys map[string][]byte, current string) (*Box, error) {
	b := &Box{aeads: make(map[string]cipher.AEAD, len(keys)), current: current}
	for id, k := range keys {
		if !keyID.MatchString(id) {
			return nil, fmt.Errorf("secretbox: key id %q is not 1-32 of a-z, 0-9, _ and -", id)
		}
		if len(k) != KeySize {
			return nil, fmt.Errorf("secretbox: key %q has %d bytes, want %d", id, len(k), KeySize)
		}
		block, err := aes.NewCipher(k)
		if err != nil {
			return nil, err
		}
		if b.aeads[id], err = cipher.NewGCM(block); err != nil {
			return nil, err
		}
	}
	if _, ok := b.aeads[current]; !ok {
		return nil, fmt.Errorf("secretbox: the current key %q is not among the keys", current)
	}
	return b, nil
}

// Seal seals plain under the current key, bound to aad; it returns the nonce and ciphertext and the
// key's id (store both).
func (b *Box) Seal(plain, aad []byte) (sealed []byte, keyID string, err error) {
	a := b.aeads[b.current]
	nonce := make([]byte, a.NonceSize(), a.NonceSize()+len(plain)+a.Overhead())
	if _, err := rand.Read(nonce); err != nil {
		return nil, "", fmt.Errorf("secretbox: nonce: %w", err)
	}
	return a.Seal(nonce, nonce, plain, aad), b.current, nil
}

// Open opens a value sealed with key keyID and bound to aad.
func (b *Box) Open(sealed []byte, keyID string, aad []byte) ([]byte, error) {
	a, ok := b.aeads[keyID]
	if !ok {
		return nil, ErrUnknownKey
	}
	if len(sealed) < a.NonceSize()+a.Overhead() {
		return nil, ErrOpen
	}
	plain, err := a.Open(nil, sealed[:a.NonceSize()], sealed[a.NonceSize():], aad)
	if err != nil {
		return nil, ErrOpen
	}
	return plain, nil
}
