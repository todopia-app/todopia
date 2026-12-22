//go:build integration

package calendarapi_test

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"todopia/server/internal/calendars/icloud/icloudtest"
	"todopia/server/internal/calendars/link/linktest"
	"todopia/server/internal/platform/db/q"
)

// iCloud end to end (spec 2026-12-20 §4.5): the real routes, connect flow and loop over a fake CalDAV service.

func (e *env) addICloud(email, password string) *httptest.ResponseRecorder {
	return e.send(http.MethodPost, "/api/calendars/icloud?ws="+e.ws.String(), e.tok, `{"email":"`+email+`","password":"`+password+`"}`)
}

func TestICloudConnectsAndFollows(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	e.apple.AddCalendar("home", "Home", "#1BADF8FF", false)
	e.apple.AddCalendar("team", "Team", "", true)
	e.apple.Put("home", "standup", linktest.Event(standup), linktest.Event("UID:standup", "RECURRENCE-ID;TZID=W. Europe Standard Time:20261201T090000", "STATUS:CANCELLED"))
	e.apple.Put("home", "review", linktest.Event(review))
	e.apple.Put("team", "x", linktest.Event("UID:x", "SUMMARY:Hidden", "DTSTART:20261201T090000Z"))
	if rec := e.addICloud(icloudtest.User, icloudtest.Password); rec.Code != http.StatusNoContent {
		t.Fatalf("connect = %d %s", rec.Code, rec.Body)
	}
	e.pass()
	e.wantTitles("the person's own calendar, not the shared one", "Standup", "Standup", "Review")
	acc := e.account(e.ws)
	if a, _ := q.New(e.pool).GetCalendarAccount(e.ctx, pgu(acc)); a.Email != icloudtest.User || a.Provider != "icloud" {
		t.Fatalf("account %+v", a)
	}
	if n := e.count(`SELECT count(*) FROM calendar_account_secret WHERE position('abcd' in encode(refresh_token, 'escape')) > 0`); n != 0 {
		t.Fatal("the password is stored in the clear")
	}
	// The series changes as one item: its cancelled instance is back, with nothing left of the exception.
	e.apple.Put("home", "standup", linktest.Event(standup))
	e.check()
	e.wantTitles("the exception undone", "Standup", "Standup", "Standup", "Review")
	e.apple.Delete("home", "standup")
	e.check()
	e.wantTitles("the item deleted", "Review")
	if n := e.count(`SELECT count(*) FROM calendar_source_event`); n != 1 {
		t.Fatalf("source rows = %d, want 1", n)
	}
	e.apple.RemoveCalendar("home")
	e.check()
	e.wantTitles("the calendar deleted")

	// The password revoked: the account asks for a new one, and the same Apple Account takes it.
	e.apple.Revoke()
	e.check()
	if e.state(acc) != "reconnect" {
		t.Fatalf("state = %s", e.state(acc))
	}
	if n := e.count(`SELECT count(*) FROM calendar_revocation`); n != 0 {
		t.Fatal("an iCloud password cannot be revoked from here")
	}
}

func TestICloudRefusals(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	for _, tc := range []struct{ email, password, want string }{
		{icloudtest.User, "my real password", "not_app_password"},
		{icloudtest.User, "aaaa-bbbb-cccc-dddd", "bad_password"},
		{"nobody", icloudtest.Password, "bad_password"},
	} {
		if rec := e.addICloud(tc.email, tc.password); rec.Code != http.StatusUnprocessableEntity || errorCode(t, rec) != tc.want {
			t.Errorf("%s / %s: %d %s", tc.email, tc.password, rec.Code, rec.Body)
		}
	}
	// What is no app-specific password was never sent: the one request is the well-formed wrong one's.
	if n := len(e.apple.Requests()); n != 1 {
		t.Fatalf("%d requests to Apple: %v", n, e.apple.Requests())
	}
	if n := e.count(`SELECT count(*) FROM calendar_account`); n != 0 {
		t.Fatalf("%d accounts", n)
	}
}

func TestICloudTwiceIsOneAccount(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	for range 2 {
		if rec := e.addICloud(icloudtest.User, icloudtest.Password); rec.Code != http.StatusNoContent {
			t.Fatalf("connect = %d %s", rec.Code, rec.Body)
		}
	}
	if n := e.count(`SELECT count(*) FROM calendar_account`); n != 1 {
		t.Fatalf("accounts = %d", n)
	}
}
