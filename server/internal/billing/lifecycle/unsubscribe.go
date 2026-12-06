package lifecycle

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"fmt"
	"net/url"

	"github.com/google/uuid"

	"todopia/server/internal/platform/config"
	"todopia/server/internal/platform/db/q"
)

// ErrBadToken is an unsubscribe token that is not one this server signed.
var ErrBadToken = errors.New("lifecycle: bad unsubscribe token")

// UnsubscribePath is the opt-out route (api/billingapi).
const UnsubscribePath = "/api/mail/unsubscribe"

// tokenDomain separates the token's MAC from any other use of the key.
const tokenDomain = "todopia lifecycle unsubscribe v1\x00"

// macLen is the MAC's length in the token (128 bits).
const macLen = 16

// Token is the user's signed opt-out token: base64url(user id ‖ HMAC-SHA256(key, domain ‖ user id)[:16]). It never
// expires: an old mail's link keeps working.
func Token(key []byte, user uuid.UUID) string {
	b := make([]byte, 0, len(user)+macLen)
	b = append(b, user[:]...)
	b = append(b, mac(key, user)...)
	return base64.RawURLEncoding.EncodeToString(b)
}

// ParseToken is the user a token names, its MAC compared in constant time; ErrBadToken otherwise.
func ParseToken(key []byte, token string) (uuid.UUID, error) {
	b, err := base64.RawURLEncoding.Strict().DecodeString(token)
	if err != nil || len(b) != len(uuid.UUID{})+macLen || len(key) == 0 {
		return uuid.Nil, ErrBadToken
	}
	user, err := uuid.FromBytes(b[:16])
	if err != nil {
		return uuid.Nil, ErrBadToken
	}
	if !hmac.Equal(b[16:], mac(key, user)) {
		return uuid.Nil, ErrBadToken
	}
	return user, nil
}

// UnsubscribeURL is the user's one-click opt-out link under origin.
func UnsubscribeURL(origin string, key []byte, user uuid.UUID) string {
	return origin + UnsubscribePath + "?t=" + url.QueryEscape(Token(key, user))
}

func mac(key []byte, user uuid.UUID) []byte {
	h := hmac.New(sha256.New, key)
	h.Write([]byte(tokenDomain))
	h.Write(user[:])
	return h.Sum(nil)[:macLen]
}

// Unsubscriber turns the personal and activation mail off for a token's account (app_user.lifecycle_mail_off);
// the trial notices still go.
type Unsubscriber struct {
	DB q.DBTX
	// Key is TP_MAIL_UNSUBSCRIBE_KEY (printed only as set / unset).
	Key config.SecretKey
}

// Check is ErrBadToken for a token this server did not sign (the confirm page's check: it changes nothing).
func (u *Unsubscriber) Check(token string) error {
	_, err := ParseToken(u.Key, token)
	return err
}

// Unsubscribe sets the opt-out of the account token names: ErrBadToken for a token this server did not sign; an
// account that no longer exists, or one already out, is no error (the link answers the same either way).
func (u *Unsubscriber) Unsubscribe(ctx context.Context, token string) error {
	user, err := ParseToken(u.Key, token)
	if err != nil {
		return err
	}
	if err := q.New(u.DB).SetLifecycleMailOff(ctx, pgUUID(user)); err != nil {
		return fmt.Errorf("lifecycle: unsubscribe: %w", err)
	}
	return nil
}
