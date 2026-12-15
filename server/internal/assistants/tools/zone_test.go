package tools_test

import (
	"testing"

	"todopia/server/internal/assistants/tools"
)

// The zone a tool works in (spec §2 "Time zone"): the call's, else the settings', else the grant's, else the latest
// timed task's; a name planner.LoadZone refuses is skipped; none known → ok false.
func TestResolveZoneOrder(t *testing.T) {
	const (
		call     = "America/New_York"
		settings = "Europe/Berlin"
		grant    = "Asia/Tokyo"
		task     = "Australia/Sydney"
	)
	cases := []struct {
		name                        string
		call, settings, grant, task string
		want                        string
		ok                          bool
	}{
		{"the call's first", call, settings, grant, task, call, true},
		{"then the settings'", "", settings, grant, task, settings, true},
		{"then the grant's", "", "", grant, task, grant, true},
		{"then the latest timed task's", "", "", "", task, task, true},
		{"UTC is a zone", "UTC", settings, grant, task, "UTC", true},
		{"an unknown call zone is skipped", "Mars/Olympus_Mons", settings, grant, task, settings, true},
		{"an offset is no zone", "+02:00", "", grant, task, grant, true},
		{"Local is the server's, never a person's", "Local", "", "", task, task, true},
		{"a malformed settings zone is skipped", "", "Europe/./Berlin", grant, task, grant, true},
		{"an invalid grant zone is skipped", "", "", "Nowhere", task, task, true},
		{"none known", "", "", "", "", "", false},
		{"only invalid names", "Mars/Olympus_Mons", "Local", "+02:00", "Europe//Berlin", "", false},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got, ok := tools.ResolveZone(c.call, c.settings, c.grant, c.task)
			if got != c.want || ok != c.ok {
				t.Fatalf("ResolveZone(%q, %q, %q, %q) = %q, %v; want %q, %v", c.call, c.settings, c.grant, c.task, got, ok, c.want, c.ok)
			}
		})
	}
}
