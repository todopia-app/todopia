package tools

import (
	"context"
	"fmt"
	"time"

	"todopia/server/internal/planner"
	"todopia/server/internal/platform/db/q"
)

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

// zoneUnknown is a read's zone_note when no zone is known: it answers in UTC (spec §2 "Time zone").
const zoneUnknown = "Time zone unknown — times are in UTC; ask the person which city they are in."

// readZone is the zone a read answers in: ResolveZone's, else UTC with Note.
type readZone struct {
	Name, Note string
	Loc        *time.Location
}

// zoneOf is ResolveZone for a call: it reads the person's settings only when the call's zone does not load, and their
// latest timed task only when no zone before it does. ok is false when none is known.
func (t *toolset) zoneOf(ctx context.Context, c Caller, call string) (name string, ok bool, err error) {
	loads := func(z string) bool { _, ok := planner.LoadZone(z); return ok }
	var settings, latest string
	if !loads(call) {
		ws := pgUUID(c.WorkspaceID)
		if settings, err = t.q.AssistantSettingsZone(ctx, q.AssistantSettingsZoneParams{WorkspaceID: ws, UserID: pgUUID(c.UserID)}); err != nil {
			return "", false, fmt.Errorf("zone: settings: %w", err)
		}
		if !loads(settings) && !loads(c.Zone) {
			if latest, err = t.q.AssistantLatestTaskZone(ctx, ws); err != nil {
				return "", false, fmt.Errorf("zone: latest task: %w", err)
			}
		}
	}
	name, ok = ResolveZone(call, settings, c.Zone, latest)
	return name, ok, nil
}

// readZone is the zone a read answers in: zoneOf's, else UTC and the note asking for the person's city.
func (t *toolset) readZone(ctx context.Context, c Caller, call string) (readZone, error) {
	name, ok, err := t.zoneOf(ctx, c, call)
	if err != nil {
		return readZone{}, err
	}
	if !ok {
		return readZone{Name: "UTC", Note: zoneUnknown, Loc: time.UTC}, nil
	}
	loc, _ := planner.LoadZone(name)
	return readZone{Name: name, Loc: loc}, nil
}
