package connect

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"unicode/utf8"

	"github.com/google/uuid"

	"todopia/server/internal/calendars/icloud"
	"todopia/server/internal/calendars/provider"
	"todopia/server/internal/planner/calendar"
)

// Results of an iCloud connect, beside Connected, Limit and Unreachable.
const (
	// NotAppPassword: the text has not the form of an app-specific password; it was sent nowhere.
	NotAppPassword Result = "not_app_password"
	// BadPassword: Apple refused the email with the password.
	BadPassword Result = "bad_password"
)

// maxEmail is the longest email an account keeps.
const maxEmail = 320

// ConnectICloud connects an Apple Account's calendars for user in ws with an app-specific password, or renews the
// password of the account that is connected already.
func (s *Service) ConnectICloud(ctx context.Context, user, ws uuid.UUID, email, password string) (Result, error) {
	if s.icloud == nil {
		return "", ErrOff
	}
	email = strings.TrimSpace(email)
	password, err := icloud.NormalizePassword(password)
	if err != nil {
		return NotAppPassword, nil
	}
	if !strings.Contains(email, "@") || !utf8.ValidString(email) || utf8.RuneCountInString(email) > maxEmail {
		return BadPassword, nil
	}
	secret, subject, err := s.icloud.Discover(ctx, email, password)
	switch {
	case errors.Is(err, provider.ErrInvalidGrant):
		return BadPassword, nil
	case err != nil:
		s.log.Warn("calendar connect: iCloud discovery failed", "user", user, "err", err)
		return Unreachable, nil
	}
	sealed, err := json.Marshal(secret)
	if err != nil {
		return "", err
	}
	return s.connected(ctx, user, ws, grant{provider: calendar.ProviderICloud, subject: subject, email: email, secret: string(sealed)})
}
