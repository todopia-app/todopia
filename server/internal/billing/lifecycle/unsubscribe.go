package lifecycle

import (
	"context"
	"fmt"
	"net/url"

	"github.com/google/uuid"

	"todopia/server/internal/platform/config"
	"todopia/server/internal/platform/db/q"
	"todopia/server/internal/platform/mailtoken"
)

// ErrBadToken is an unsubscribe token that is not one this server signed.
var ErrBadToken = mailtoken.ErrBadToken

// UnsubscribePath is the opt-out route (api/billingapi).
const UnsubscribePath = "/api/mail/unsubscribe"

// tokenDomain separates the token's MAC from any other use of the key; it is part of every link already mailed,
// so it never changes.
const tokenDomain = "todopia lifecycle unsubscribe v1\x00"

// Token is the user's signed opt-out token (platform/mailtoken, this mail's domain). It never expires: an old
// mail's link keeps working.
func Token(key []byte, user uuid.UUID) string {
	return mailtoken.Token(config.SecretKey(key), tokenDomain, user)
}

// ParseToken is the user a token names, its MAC compared in constant time; ErrBadToken otherwise.
func ParseToken(key []byte, token string) (uuid.UUID, error) {
	return mailtoken.Parse(config.SecretKey(key), tokenDomain, token)
}

// UnsubscribeURL is the user's one-click opt-out link under origin.
func UnsubscribeURL(origin string, key []byte, user uuid.UUID) string {
	return origin + UnsubscribePath + "?t=" + url.QueryEscape(Token(key, user))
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
