package weekly

import (
	"errors"

	"github.com/google/uuid"
)

// FailStats makes l's read of user's numbers fail after the claim, as a broken row or a lost connection would.
func FailStats(l *Loop, user uuid.UUID) {
	l.statsFail = func(u uuid.UUID) error {
		if u == user {
			return errors.New("weekly test: the numbers do not read")
		}
		return nil
	}
}
