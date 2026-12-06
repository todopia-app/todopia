// Package password hashes and verifies passwords with argon2id, stored in PHC string format
// so the parameters can be raised later; a verified hash with outdated parameters asks to be
// rehashed. At most maxConcurrent hash/verify operations run at once.
package password

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"fmt"
	"strings"
	"sync/atomic"
	"unicode/utf8"

	"golang.org/x/crypto/argon2"
)

// ErrWeak is returned by Check for a password outside the allowed length.
var ErrWeak = errors.New("weak password")

const (
	minRunes = 10
	maxRunes = 128

	memoryKiB uint32 = 19456 // 19 MiB
	timeCost  uint32 = 2
	threads   uint8  = 1
	saltLen          = 16
	keyLen    uint32 = 32

	// maxConcurrent bounds simultaneous hash/verify operations: each holds ~19 MiB, and a
	// burst of sign-ins must not exhaust the host.
	maxConcurrent = 4
)

// dummyHash is a well-formed hash nobody knows the preimage of, used by VerifyDummy so that an
// unknown account costs as much time as a wrong password.
const dummyHash = "$argon2id$v=19$m=19456,t=2,p=1$ZHVtbXktc2FsdC0xMjM0NQ$2q3m4yyJ1pGqkQbEVEZ3gPpEoG1J2n2sBWzPiv3FQ1k"

type params struct {
	memory  uint32
	time    uint32
	threads uint8
}

var current = params{memory: memoryKiB, time: timeCost, threads: threads}

var sem = make(chan struct{}, maxConcurrent)

// acquire takes a slot, waiting until one is free or ctx is done.
func acquire(ctx context.Context) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	select {
	case sem <- struct{}{}:
		return nil
	default:
	}
	if onWait != nil {
		onWait()
	}
	select {
	case sem <- struct{}{}:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

// onWait is a test hook, called when acquire finds every slot taken, just before it blocks.
var onWait func()

func releaseSlot() { <-sem }

// Check reports ErrWeak unless pw is 10 to 128 characters (counted in runes).
func Check(pw string) error {
	if n := utf8.RuneCountInString(pw); n < minRunes || n > maxRunes {
		return ErrWeak
	}
	return nil
}

// Hash returns the argon2id PHC string of pw with a fresh random salt. It waits for a free
// slot and returns ctx.Err() if ctx ends first.
func Hash(ctx context.Context, pw string) (string, error) {
	if err := acquire(ctx); err != nil {
		return "", err
	}
	defer releaseSlot()
	salt := make([]byte, saltLen)
	if _, err := rand.Read(salt); err != nil {
		return "", fmt.Errorf("password: salt: %w", err)
	}
	key := argon2.IDKey([]byte(pw), salt, current.time, current.memory, current.threads, keyLen)
	return encode(current, salt, key), nil
}

// Verify reports whether pw matches encoded. rehash is true when the password matched but
// encoded was made with parameters other than the current ones. A malformed encoded value
// is an error.
func Verify(ctx context.Context, pw, encoded string) (ok, rehash bool, err error) {
	p, salt, want, err := decode(encoded)
	if err != nil {
		return false, false, err
	}
	if err := acquire(ctx); err != nil {
		return false, false, err
	}
	defer releaseSlot()
	verifyCount.Add(1)
	got := argon2.IDKey([]byte(pw), salt, p.time, p.memory, p.threads, uint32(len(want)))
	if subtle.ConstantTimeCompare(got, want) != 1 {
		return false, false, nil
	}
	return true, p != current || len(want) != int(keyLen) || len(salt) != saltLen, nil
}

// VerifyDummy performs one verification against a fixed hash and discards the result, so
// sign-in for an unknown or password-less account takes as long as for a wrong password.
func VerifyDummy(ctx context.Context, pw string) {
	_, _, _ = Verify(ctx, pw, dummyHash)
}

// verifyCount counts argon2 verifications (Verify and VerifyDummy) for tests.
var verifyCount atomic.Int64

// VerifyCount returns how many argon2 verifications this process has run. It exists for tests
// that assert a code path spends a verification (e.g. sign-in for an unknown email).
func VerifyCount() int64 { return verifyCount.Load() }

var b64 = base64.RawStdEncoding

func encode(p params, salt, key []byte) string {
	return fmt.Sprintf("$argon2id$v=%d$m=%d,t=%d,p=%d$%s$%s",
		argon2.Version, p.memory, p.time, p.threads, b64.EncodeToString(salt), b64.EncodeToString(key))
}

var errMalformed = errors.New("password: malformed hash")

// decode parses a PHC argon2id string. Zero cost parameters are rejected (argon2.IDKey panics
// on them), as are empty salts and keys.
func decode(encoded string) (p params, salt, key []byte, err error) {
	parts := strings.Split(encoded, "$")
	// "", "argon2id", "v=19", "m=..,t=..,p=..", salt, key
	if len(parts) != 6 || parts[0] != "" || parts[1] != "argon2id" {
		return p, nil, nil, errMalformed
	}
	var version int
	if _, err := fmt.Sscanf(parts[2], "v=%d", &version); err != nil || version != argon2.Version {
		return p, nil, nil, errMalformed
	}
	var threads8 uint
	if _, err := fmt.Sscanf(parts[3], "m=%d,t=%d,p=%d", &p.memory, &p.time, &threads8); err != nil {
		return p, nil, nil, errMalformed
	}
	if p.memory == 0 || p.time == 0 || threads8 == 0 || threads8 > 255 {
		return p, nil, nil, errMalformed
	}
	p.threads = uint8(threads8)
	if salt, err = b64.DecodeString(parts[4]); err != nil || len(salt) == 0 {
		return p, nil, nil, errMalformed
	}
	if key, err = b64.DecodeString(parts[5]); err != nil || len(key) == 0 {
		return p, nil, nil, errMalformed
	}
	return p, salt, key, nil
}
