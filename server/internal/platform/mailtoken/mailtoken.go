// Package mailtoken is the signed, non-expiring token of a mail's one-click opt-out link, and the key it is signed
// with: TP_MAIL_UNSUBSCRIBE_KEY when set, else a random one stored once in server_secret (self-host sets nothing).
package mailtoken

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"todopia/server/internal/platform/config"
	"todopia/server/internal/platform/db/q"
)

// ErrBadToken is a token that is not one this server signed (for that domain).
var ErrBadToken = errors.New("mailtoken: bad token")

// macLen is the MAC's length in the token (128 bits).
const macLen = 16

// keyLen is the length of a generated key.
const keyLen = 32

// Token is the user's signed token: base64url(user id ‖ HMAC-SHA256(key, domain ‖ user id)[:16]). The domain
// separates one kind of link from another (a token of one never opens another). It never expires.
func Token(key config.SecretKey, domain string, user uuid.UUID) string {
	b := make([]byte, 0, len(user)+macLen)
	b = append(b, user[:]...)
	b = append(b, mac(key, domain, user)...)
	return base64.RawURLEncoding.EncodeToString(b)
}

// Parse is the user a token names, its MAC compared in constant time; ErrBadToken otherwise (also with no key).
func Parse(key config.SecretKey, domain, token string) (uuid.UUID, error) {
	b, err := base64.RawURLEncoding.Strict().DecodeString(token)
	if err != nil || len(b) != len(uuid.UUID{})+macLen || len(key) == 0 {
		return uuid.Nil, ErrBadToken
	}
	user, err := uuid.FromBytes(b[:16])
	if err != nil {
		return uuid.Nil, ErrBadToken
	}
	if !hmac.Equal(b[16:], mac(key, domain, user)) {
		return uuid.Nil, ErrBadToken
	}
	return user, nil
}

func mac(key config.SecretKey, domain string, user uuid.UUID) []byte {
	h := hmac.New(sha256.New, key)
	h.Write([]byte(domain))
	h.Write(user[:])
	return h.Sum(nil)[:macLen]
}

// Key is the signing key: configured when it is set, else the server_secret row name, created on first use. The row
// is inserted with ON CONFLICT DO NOTHING and read back, so servers racing on a fresh database agree on one key.
func Key(ctx context.Context, qs *q.Queries, configured config.SecretKey, name string) (config.SecretKey, error) {
	if len(configured) > 0 {
		return configured, nil
	}
	v, err := qs.GetServerSecret(ctx, name)
	if err == nil {
		return config.SecretKey(v), nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return nil, fmt.Errorf("mailtoken: read key %s: %w", name, err)
	}
	fresh := make([]byte, keyLen)
	if _, err := rand.Read(fresh); err != nil {
		return nil, fmt.Errorf("mailtoken: key %s: %w", name, err)
	}
	if err := qs.InsertServerSecret(ctx, q.InsertServerSecretParams{Name: name, Value: fresh}); err != nil {
		return nil, fmt.Errorf("mailtoken: store key %s: %w", name, err)
	}
	v, err = qs.GetServerSecret(ctx, name)
	if err != nil {
		return nil, fmt.Errorf("mailtoken: read key %s: %w", name, err)
	}
	return config.SecretKey(v), nil
}
