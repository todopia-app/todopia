package loop

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"strings"
	"time"

	"github.com/google/uuid"

	"todopia/server/internal/planner/recurrence"
	"todopia/server/internal/planner/series"
	"todopia/server/internal/planner/task"
)

// Cuts of the payload's free text (spec §5.7, A20): with every rune escaped to
// six bytes the JSON stays far below push.MaxPayload.
const (
	maxTitleRunes = 200
	maxListRunes  = 100
	// lateCut is how late a row may still be sent (O9, A7); also the TTL's horizon.
	lateCut = time.Hour
	// minTTL is the shortest TTL sent: push services round a TTL down.
	minTTL = time.Minute
)

// Payload is a reminder push's JSON (spec §5.7, A20): data the service worker
// formats in the device's zone and locale ("Stand-up · 10:00", web/src/sw).
type Payload struct {
	V    int    `json:"v"`
	Task string `json:"task"`
	// Occ is the occurrence's date for a due-mode series, "" otherwise.
	Occ   string `json:"occ"`
	Title string `json:"title"`
	List  string `json:"list"`
	// Kind is "timed" (Start an RFC 3339 UTC instant) or "allDay" (Start a date).
	Kind   string `json:"kind"`
	Start  string `json:"start"`
	Clock  string `json:"clock"`
	FireAt string `json:"fireAt"`
}

// NewPayload is the push for t's reminder firing at fireAt for the occurrence
// on occ (a plain task's start date), t's list named list, the owner's
// time_format timeFormat. False when t has no readable schedule.
func NewPayload(t task.Task, occ recurrence.Day, fireAt time.Time, list string, timeFormat int16) (Payload, bool) {
	var st series.Start
	occStr := ""
	if s, ok := series.Of(t); ok {
		st = s.Start(t, occ)
		if s.Mode == task.RepeatDue {
			occStr = occ.String()
		}
	} else if st, ok = series.StartOf(t); !ok {
		return Payload{}, false
	}
	p := Payload{
		V: 1, Task: t.ID.String(), Occ: occStr,
		Title: cut(t.Title, maxTitleRunes), List: cut(list, maxListRunes),
		Clock: Clock(timeFormat), FireAt: fireAt.UTC().Format(time.RFC3339),
	}
	if st.AllDay {
		p.Kind, p.Start = "allDay", st.Day.String()
	} else {
		p.Kind, p.Start = "timed", st.At.UTC().Format(time.RFC3339)
	}
	return p, true
}

// Encode is the payload's JSON.
func (p Payload) Encode() ([]byte, error) { return json.Marshal(p) }

// Clock is the payload's clock for a user's time_format: 2 → 12h, anything
// else (0, unset, included) → 24h, the default for everyone (owner 2026-12-15).
func Clock(timeFormat int16) string {
	if timeFormat == 2 {
		return "12h"
	}
	return "24h"
}

// Topic is the push's Topic for (task, reminder code): base64url(SHA-256(task
// id + code)), unpadded, its first 32 characters. A duplicate send (A14)
// replaces the undelivered one at the push service.
func Topic(task uuid.UUID, code string) string {
	sum := sha256.Sum256([]byte(task.String() + code))
	return base64.RawURLEncoding.EncodeToString(sum[:])[:32]
}

// TTL is how long the push service may hold the push: until an hour after the
// fire (O9, A7), at least a minute.
func TTL(fireAt, now time.Time) time.Duration {
	return max(fireAt.Add(lateCut).Sub(now), minTTL)
}

// cut is s as valid UTF-8 cut at n runes.
func cut(s string, n int) string {
	s = strings.ToValidUTF8(s, "�")
	i := 0
	for j := range s {
		if i == n {
			return s[:j]
		}
		i++
	}
	return s
}
