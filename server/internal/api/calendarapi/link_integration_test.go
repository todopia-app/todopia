//go:build integration

package calendarapi_test

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"google.golang.org/protobuf/types/known/fieldmaskpb"

	"todopia/server/internal/calendars/link"
	"todopia/server/internal/calendars/link/linktest"
	"todopia/server/internal/calendars/model"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

// Calendar links end to end (spec 2026-12-20 §4.4, §4.6): the real routes, connect flow and loop over a fake host of
// published calendars.

const (
	standup = "UID:standup\r\nSUMMARY:Standup\r\nDTSTART;TZID=W. Europe Standard Time:20261130T090000\r\nDTEND;TZID=W. Europe Standard Time:20261130T091500\r\nRRULE:FREQ=DAILY;COUNT=3"
	review  = "UID:review\r\nSUMMARY:Review\r\nDTSTART:20261202T140000Z\r\nDTEND:20261202T150000Z"
)

// send sends a JSON body from the app's own origin.
func (e *env) send(method, path, tok, body string) *httptest.ResponseRecorder {
	e.t.Helper()
	req := httptest.NewRequestWithContext(e.ctx, method, path, strings.NewReader(body))
	req.Header.Set("Origin", origin)
	req.AddCookie(&http.Cookie{Name: "tp_session", Value: tok})
	rec := httptest.NewRecorder()
	e.h.ServeHTTP(rec, req)
	return rec
}

func (e *env) addLink(address string) *httptest.ResponseRecorder {
	return e.send(http.MethodPost, "/api/calendars/link?ws="+e.ws.String(), e.tok, `{"url":"`+address+`"}`)
}

// pass runs the due jobs.
func (e *env) pass() {
	e.t.Helper()
	if _, err := e.loop.Pass(e.ctx); err != nil {
		e.t.Fatal(err)
	}
}

// check moves the clock past the poll and runs the jobs due by then.
func (e *env) check() {
	e.t.Helper()
	e.clk.add(16 * time.Minute)
	e.pass()
}

func (e *env) titles() []string {
	e.t.Helper()
	rows, err := e.pool.Query(e.ctx, `SELECT title FROM external_event WHERE workspace_id = $1 ORDER BY start_at, title`, pgu(e.ws))
	if err != nil {
		e.t.Fatal(err)
	}
	defer rows.Close()
	out := []string{}
	for rows.Next() {
		var s string
		if err := rows.Scan(&s); err != nil {
			e.t.Fatal(err)
		}
		out = append(out, s)
	}
	return out
}

func (e *env) wantTitles(what string, want ...string) {
	e.t.Helper()
	if got := e.titles(); strings.Join(got, ",") != strings.Join(want, ",") {
		e.t.Fatalf("%s: %v, want %v", what, got, want)
	}
}

func (e *env) state(account uuid.UUID) string {
	e.t.Helper()
	a, err := q.New(e.pool).GetCalendarAccount(e.ctx, pgu(account))
	if err != nil {
		e.t.Fatal(err)
	}
	return a.State
}

func (e *env) calendar(account uuid.UUID) q.ExternalCalendar {
	e.t.Helper()
	c, err := q.New(e.pool).GetExternalCalendar(e.ctx, pgu(model.CalendarID(account, link.CalendarID)))
	if err != nil {
		e.t.Fatal(err)
	}
	return c
}

func (e *env) count(query string, args ...any) (n int) {
	e.t.Helper()
	if err := e.pool.QueryRow(e.ctx, query, args...).Scan(&n); err != nil {
		e.t.Fatal(err)
	}
	return n
}

func TestLinkConnectsAndFollows(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	address := e.host.Publish("/ada.ics", "Work", linktest.Event(standup), linktest.Event(review))
	if rec := e.addLink(address); rec.Code != http.StatusNoContent {
		t.Fatalf("connect = %d %s", rec.Code, rec.Body)
	}
	e.pass()
	e.wantTitles("first load", "Standup", "Standup", "Standup", "Review")
	acc := e.account(e.ws)
	c := e.calendar(acc)
	if c.Name != "Work" || c.Hidden || c.LoadState != "loaded" || c.Access != "reader" || e.state(acc) != "ok" {
		t.Fatalf("calendar %+v", c)
	}
	// The address is sealed: nothing a device or the database's reader gets holds it.
	a, _ := q.New(e.pool).GetCalendarAccount(e.ctx, pgu(acc))
	if a.DisplayName != "127.0.0.1" || a.Email != "" {
		t.Fatalf("account %+v", a)
	}
	if n := e.count(`SELECT count(*) FROM calendar_account_secret WHERE position('ada.ics' in encode(refresh_token, 'escape')) > 0 OR subject LIKE '%ada%'`); n != 0 {
		t.Fatal("the address is stored in the clear")
	}

	// Nothing changed: nothing written but the account's synced mark.
	changes := `SELECT count(*) FROM changes WHERE workspace_id = $1 AND entity = 9`
	before := e.count(changes, pgu(e.ws))
	e.check()
	if after := e.count(changes, pgu(e.ws)); after != before {
		t.Fatalf("an unchanged file wrote %d changes", after-before)
	}
	// A moved meeting is one change, a removed series three purges.
	e.host.Publish("/ada.ics", "Work", linktest.Event(strings.Replace(review, "T140000Z", "T143000Z", 1)), linktest.Event(standup))
	e.check()
	if after := e.count(changes, pgu(e.ws)); after != before+1 {
		t.Fatalf("a moved meeting wrote %d changes", after-before)
	}
	e.host.Publish("/ada.ics", "Work", linktest.Event(review))
	e.check()
	e.wantTitles("the series removed", "Review")
	// An empty calendar is a real one.
	e.host.Publish("/ada.ics", "Work")
	e.check()
	e.wantTitles("emptied")
	if e.state(acc) != "ok" {
		t.Fatal("an empty calendar is no broken link")
	}
}

func TestLinkRefusals(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	e.host.Serve("/page.ics", 200, "<!DOCTYPE html><html></html>", nil)
	e.host.Serve("/text.ics", 200, "hello", nil)
	e.host.Serve("/gone.ics", 404, "", nil)
	e.host.Serve("/down.ics", 502, "", nil)
	for address, want := range map[string]string{
		"calendar.ics": "not_link", "http://example.com/a.ics": "not_https", e.host.URL("/page.ics"): "web_page", e.host.URL("/text.ics"): "not_calendar",
		e.host.URL("/gone.ics"): "refused", e.host.URL("/down.ics"): "unreachable", "https://10.0.0.1/a.ics": "unreachable", "https://nowhere.invalid/a.ics": "unreachable",
	} {
		if rec := e.addLink(address); rec.Code != http.StatusUnprocessableEntity || errorCode(t, rec) != want {
			t.Errorf("%s: %d %s, want %s", address, rec.Code, rec.Body, want)
		}
	}
	if n := e.count(`SELECT count(*) FROM calendar_account`); n != 0 {
		t.Fatalf("%d accounts after refusals", n)
	}
	if rec := e.send(http.MethodPost, "/api/calendars/link?ws="+e.ws.String(), e.tok, `{`); rec.Code != http.StatusBadRequest {
		t.Fatalf("a broken body: %d", rec.Code)
	}
}

func TestLinkTwiceAndLimit(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	for i := range 10 {
		address := e.host.Publish("/"+string(rune('a'+i))+".ics", "C", linktest.Event(review))
		for range 2 { // the same link again is the same account
			if rec := e.addLink(address); rec.Code != http.StatusNoContent {
				t.Fatalf("link %d = %d %s", i, rec.Code, rec.Body)
			}
		}
	}
	if n := e.count(`SELECT count(*) FROM calendar_account`); n != 10 {
		t.Fatalf("accounts = %d, want 10", n)
	}
	if rec := e.addLink(e.host.Publish("/z.ics", "C")); rec.Code != 422 || errorCode(t, rec) != "limit" {
		t.Fatalf("the 11th: %d %s", rec.Code, rec.Body)
	}
	// Links do not use up the places of the accounts one signs in to.
	if to := e.connectAs(e.ws, e.tok); to != "/app/#calendars=connected" {
		t.Fatalf("Google beside 10 links: %s", to)
	}
}

// A link that turned into a web page keeps the events and, when it lasts, asks for a new one, which keeps the
// calendar's id, name, colour and switch.
func TestLinkStopsWorkingAndIsReplaced(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	address := e.host.Publish("/old.ics", "Work", linktest.Event(review))
	if rec := e.addLink(address); rec.Code != http.StatusNoContent {
		t.Fatalf("connect = %d", rec.Code)
	}
	e.pass()
	acc := e.account(e.ws)
	cal := model.CalendarID(acc, link.CalendarID)
	res, err := e.eng.Apply(e.ctx, e.ws, e.user, []*pb.Mutation{{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_EXTERNAL_CALENDAR,
		Id: cal.String(), Op: pb.Op_OP_UPDATE, Mask: &fieldmaskpb.FieldMask{Paths: []string{"name", "color"}},
		Patch: &pb.Mutation_ExternalCalendar{ExternalCalendar: &pb.ExternalCalendar{Name: "Mine", Color: "pink"}}}})
	if err != nil || res[0].GetReject() != nil {
		t.Fatalf("rename: %v %v", res, err)
	}
	e.host.Serve("/old.ics", 200, "<html>Sign in</html>", nil)
	e.check()
	if e.state(acc) != "ok" {
		t.Fatal("one refusal is not the end of a link")
	}
	for range 8 {
		e.check()
	}
	if e.state(acc) != "reconnect" {
		t.Fatalf("state after hours of refusals = %s", e.state(acc))
	}
	e.wantTitles("the events stay", "Review")

	put := func(path, address, tok string, ws uuid.UUID) *httptest.ResponseRecorder {
		return e.send(http.MethodPut, "/api/calendars/accounts/"+path+"/link?ws="+ws.String(), tok, `{"url":"`+address+`"}`)
	}
	fresh := e.host.Publish("/new.ics", "Published again", linktest.Event(standup))
	if rec := put(acc.String(), fresh, e.otherTok, e.ows); rec.Code != http.StatusNotFound {
		t.Fatalf("another person's link: %d", rec.Code)
	}
	if rec := put(acc.String(), e.host.URL("/old.ics"), e.tok, e.ws); rec.Code != 422 || errorCode(t, rec) != "web_page" {
		t.Fatalf("replaced by a dead one: %d %s", rec.Code, rec.Body)
	}
	if rec := put(acc.String(), fresh, e.tok, e.ws); rec.Code != http.StatusNoContent {
		t.Fatalf("replace = %d %s", rec.Code, rec.Body)
	}
	e.pass()
	e.wantTitles("the new link's events", "Standup", "Standup", "Standup")
	if c := e.calendar(acc); c.Name != "Mine" || c.Color != "pink" || c.Hidden || e.state(acc) != "ok" {
		t.Fatalf("calendar %+v state %s", c, e.state(acc))
	}
	// A link another account has cannot be given twice.
	second := e.host.Publish("/second.ics", "Second", linktest.Event(review))
	if rec := e.addLink(second); rec.Code != http.StatusNoContent {
		t.Fatalf("second = %d", rec.Code)
	}
	if rec := put(acc.String(), second, e.tok, e.ws); rec.Code != 422 || errorCode(t, rec) != "duplicate" {
		t.Fatalf("a link twice: %d %s", rec.Code, rec.Body)
	}
}

func TestLinkRemoved(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	if rec := e.addLink(e.host.Publish("/a.ics", "Work", linktest.Event(review))); rec.Code != http.StatusNoContent {
		t.Fatalf("connect = %d", rec.Code)
	}
	e.pass()
	if rec := e.do(http.MethodDelete, "/api/calendars/accounts/"+e.account(e.ws).String()+"?ws="+e.ws.String(), origin, e.tok); rec.Code != http.StatusNoContent {
		t.Fatalf("remove = %d", rec.Code)
	}
	for _, table := range []string{"calendar_account", "calendar_account_secret", "external_calendar", "external_event", "calendar_source_event", "calendar_job", "calendar_revocation"} {
		if n := e.count(`SELECT count(*) FROM ` + table); n != 0 {
			t.Errorf("%s keeps %d rows", table, n)
		}
	}
}

// Published without details, the calendar says so; published again with them, it stops saying it.
func TestLinkBusyOnly(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	busy := func(uid, day string) string {
		return linktest.Event("UID:"+uid, "SUMMARY:Busy", "DTSTART:202612"+day+"T100000Z", "DTEND:202612"+day+"T110000Z")
	}
	if rec := e.addLink(e.host.Publish("/busy.ics", "Work", busy("1", "01"), busy("2", "02"), busy("3", "03"))); rec.Code != http.StatusNoContent {
		t.Fatalf("connect = %d", rec.Code)
	}
	e.pass()
	acc := e.account(e.ws)
	if c := e.calendar(acc); c.Access != "free_busy" {
		t.Fatalf("access = %s", c.Access)
	}
	// The advice followed at the same address: the calendar stops saying it by itself.
	e.host.Publish("/busy.ics", "Work", linktest.Event(review))
	e.check()
	if c := e.calendar(acc); c.Access != "reader" {
		t.Fatalf("access after publishing with details = %s", c.Access)
	}
	e.host.Publish("/busy.ics", "Work", busy("1", "01"), busy("2", "02"), busy("3", "03"))
	e.check()
	if c := e.calendar(acc); c.Access != "free_busy" {
		t.Fatalf("access after publishing without = %s", c.Access)
	}
	full := e.host.Publish("/full.ics", "Work", linktest.Event(review))
	if rec := e.send(http.MethodPut, "/api/calendars/accounts/"+acc.String()+"/link?ws="+e.ws.String(), e.tok, `{"url":"`+full+`"}`); rec.Code != http.StatusNoContent {
		t.Fatalf("replace = %d", rec.Code)
	}
	e.pass()
	if c := e.calendar(acc); c.Access != "reader" {
		t.Fatalf("access = %s", c.Access)
	}
	e.wantTitles("with details", "Review")
}

func TestLinkNoAccess402(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	past := e.clk.now().Add(-time.Hour)
	e.setAccessUntil(&past)
	if rec := e.addLink(e.host.Publish("/a.ics", "Work")); rec.Code != http.StatusPaymentRequired {
		t.Fatalf("connect = %d %s", rec.Code, rec.Body)
	}
	if e.host.Fetches("/a.ics") != 0 {
		t.Fatal("fetched without access")
	}
}

// A link hidden long enough to stop syncing is not a link that cannot be reached.
func TestHiddenLinkStaysOK(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	if rec := e.addLink(e.host.Publish("/a.ics", "Work", linktest.Event(review))); rec.Code != http.StatusNoContent {
		t.Fatalf("connect = %d", rec.Code)
	}
	e.pass()
	acc := e.account(e.ws)
	if _, err := e.eng.Apply(e.ctx, e.ws, e.user, []*pb.Mutation{{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_EXTERNAL_CALENDAR,
		Id: model.CalendarID(acc, link.CalendarID).String(), Op: pb.Op_OP_UPDATE, Mask: &fieldmaskpb.FieldMask{Paths: []string{"hidden"}},
		Patch: &pb.Mutation_ExternalCalendar{ExternalCalendar: &pb.ExternalCalendar{Hidden: true}}}}); err != nil {
		t.Fatal(err)
	}
	e.clk.add(31 * 24 * time.Hour)
	if err := e.loop.Maintain(e.ctx); err != nil {
		t.Fatal(err)
	}
	if c := e.calendar(acc); c.LoadState != "off" {
		t.Fatalf("load state = %s", c.LoadState)
	}
	for range 3 {
		e.clk.add(7 * time.Hour)
		e.pass()
		if err := e.loop.Maintain(e.ctx); err != nil {
			t.Fatal(err)
		}
	}
	if e.state(acc) != "ok" {
		t.Fatalf("state = %s", e.state(acc))
	}
}

// The last refusal of the old link arrives after the new one is in: the new one is not blamed for it.
func TestReplacedWhileTheOldLinkIsRefused(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	if rec := e.addLink(e.host.Publish("/old.ics", "Work", linktest.Event(review))); rec.Code != http.StatusNoContent {
		t.Fatalf("connect = %d", rec.Code)
	}
	e.pass()
	acc := e.account(e.ws)
	fresh := e.host.Publish("/new.ics", "Work", linktest.Event(standup))
	e.host.Serve("/old.ics", 404, "", nil)
	e.clk.add(2 * time.Hour)
	e.pass()
	e.clk.add(3 * time.Minute)
	e.pass()
	replaced := false
	e.host.OnFetch("/old.ics", func() {
		if replaced {
			return
		}
		replaced = true
		if rec := e.send(http.MethodPut, "/api/calendars/accounts/"+acc.String()+"/link?ws="+e.ws.String(), e.tok, `{"url":"`+fresh+`"}`); rec.Code != http.StatusNoContent {
			t.Errorf("replace = %d %s", rec.Code, rec.Body)
		}
	})
	e.clk.add(5 * time.Minute)
	e.pass()
	if !replaced || e.state(acc) != "ok" {
		t.Fatalf("replaced %v, state %s", replaced, e.state(acc))
	}
	e.check()
	e.wantTitles("the new link's events", "Standup", "Standup", "Standup")
}
