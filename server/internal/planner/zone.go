package planner

import (
	"regexp"
	"sync"
	"sync/atomic"
	"time"
)

// zoneName is the grammar of an IANA zone name both sides resolve, identical to
// the web's core/time IANA pattern: time.LoadLocation opens <zoneinfo>/<name>, so
// it also loads "Europe/./Berlin" or "Europe//Berlin", which Temporal refuses (a
// series on the server would be none on the calendar).
var zoneName = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_+-]*(/[A-Za-z0-9_+-]+)*$`)

// maxZones caps the memo (the IANA set has about 600 names; a case-insensitive
// file system also loads case variants, so the grammar alone does not bound it).
const maxZones = 1024

var (
	zones     sync.Map // name → *time.Location
	zoneCount atomic.Int32
)

// IsZoneName reports whether s is spelled as an IANA zone name (the web's
// grammar), never "Local" (the server's own zone, not a name a client can mean).
func IsZoneName(s string) bool { return s != "Local" && zoneName.MatchString(s) }

// LoadZone loads a zone named as IsZoneName accepts; false otherwise or when
// the zone is unknown. Loaded zones are memoised (time.LoadLocation reads the
// zone file on every call, ≈ 11 µs; the reminder queue resolves zones per task
// per apply), at most maxZones of them; a *time.Location is immutable, so a
// memoised zone goes stale on a tzdata update only until the process restarts.
func LoadZone(name string) (*time.Location, bool) {
	if l, ok := zones.Load(name); ok {
		return l.(*time.Location), true
	}
	if !IsZoneName(name) {
		return nil, false
	}
	loc, err := time.LoadLocation(name)
	if err != nil {
		return nil, false
	}
	if zoneCount.Load() < maxZones {
		if l, loaded := zones.LoadOrStore(name, loc); loaded {
			return l.(*time.Location), true
		}
		zoneCount.Add(1)
	}
	return loc, true
}
