package tools

import "todopia/server/internal/planner"

// ResolveZone is the IANA zone a tool works in (spec §2 "Time zone"): the zone the call passes, else the person's
// user_settings.timezone, else the zone the consent page stored on the grant, else the zone of the person's latest
// timed task. A name planner.LoadZone does not load (an offset, "Local", a malformed or unknown name) is skipped; ok is
// false when none is left.
func ResolveZone(call, settings, grant, latestTask string) (zone string, ok bool) {
	for _, z := range [...]string{call, settings, grant, latestTask} {
		if z == "" {
			continue
		}
		if _, ok := planner.LoadZone(z); ok {
			return z, true
		}
	}
	return "", false
}
