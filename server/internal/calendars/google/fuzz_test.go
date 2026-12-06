package google

import (
	"encoding/json"
	"testing"
)

// FuzzParseEvents: no input panics, and every item of a well-formed page ends in Items or Dropped.
func FuzzParseEvents(f *testing.F) {
	for _, seed := range []string{
		`{"items":[{"id":"e1","status":"confirmed","start":{"date":"2026-12-01"},"end":{"date":"2026-12-02"}}]}`,
		`{"timeZone":"Europe/Berlin","items":[{"id":"e1","status":"confirmed","summary":"<b>x</b>","description":"<a href=\"https://a\">a</a>",
			"start":{"dateTime":"2026-11-27T10:00:00+01:00"},"end":{"dateTime":"2026-11-27T10:30:00+01:00"},"recurrence":["RRULE:FREQ=DAILY"]}]}`,
		`{"items":[{"id":"e9","status":"cancelled","recurringEventId":"m","originalStartTime":{"date":"2026-12-25"}}]}`,
		`{"items":[{"id":"w","eventType":"workingLocation"}]}`,
		// Runes whose lower case has another byte length, inside a script and a style (final review C1).
		`{"items":[{"id":"e2","status":"confirmed","description":"<script>ȺȺȺ</script>KKK<style>İΩ</STYLE>x","start":{"date":"2026-12-01"},"end":{"date":"2026-12-02"}}]}`,
	} {
		f.Add([]byte(seed), "UTC", false)
	}
	f.Fuzz(func(t *testing.T, body []byte, zone string, busyOnly bool) {
		p, err := ParseEvents(body, zone, busyOnly)
		if err != nil {
			return
		}
		var raw struct {
			Items []json.RawMessage `json:"items"`
		}
		if json.Unmarshal(body, &raw) != nil {
			return
		}
		if len(p.Items)+p.Dropped != len(raw.Items) {
			t.Fatalf("%d items + %d dropped != %d in the page", len(p.Items), p.Dropped, len(raw.Items))
		}
	})
}
