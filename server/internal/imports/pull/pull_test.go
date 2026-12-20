package pull

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"todopia/server/internal/imports/model"
	"todopia/server/internal/imports/mstodo"
	"todopia/server/internal/platform/msgraph"
	"todopia/server/internal/platform/msgraph/msgraphtest"
)

type obj = msgraphtest.Object

const back = "https://app.example/back"

type env struct {
	t        *testing.T
	ms       *msgraphtest.Server
	s        *Service
	logs     *strings.Builder
	user, ws uuid.UUID
}

func list(id, name, wellKnown string) obj {
	return obj{"id": id, "displayName": name, "wellknownListName": wellKnown}
}

func todo(id, title string) obj {
	return obj{"id": id, "title": title, "status": "notStarted", "createdDateTime": "2026-07-22T10:39:03Z"}
}

func setup(t *testing.T) *env {
	t.Helper()
	ms := msgraphtest.New(t)
	ms.Lists = []obj{list("d", "Tasks", "defaultList"), list("h", "Home", "none")}
	ms.Tasks["d"] = []obj{todo("1", "a"), todo("2", "b"), todo("3", "c")}
	ms.Tasks["h"] = []obj{todo("4", "d")}
	graph := &msgraph.Client{HTTP: &http.Client{Timeout: 10 * time.Second}, ClientID: msgraphtest.ClientID, ClientSecret: msgraphtest.ClientSecret,
		AuthBase: ms.AuthBase(), GraphBase: ms.GraphBase(), Sleep: func(ctx context.Context, _ time.Duration) error { return ctx.Err() }}
	logs := &strings.Builder{}
	return &env{t: t, ms: ms, logs: logs, user: uuid.New(), ws: uuid.New(), s: New(graph, back, 0, slog.New(slog.NewTextHandler(logs, nil)))}
}

// signIn goes to Microsoft and comes back.
func (e *env) signIn() {
	e.t.Helper()
	q := e.ms.SignIn(e.t, e.s.Begin(e.user, e.ws))
	e.s.Finish(e.t.Context(), e.user, q.Get("state"), q.Get("code"), q.Get("error"))
}

// settled waits for the read to end.
func (e *env) settled() Status {
	e.t.Helper()
	for range 1000 {
		if st := e.s.Status(e.user, e.ws); st.State != Reading {
			return st
		}
		time.Sleep(5 * time.Millisecond)
	}
	e.t.Fatal("still reading")
	return Status{}
}

func (e *env) snapshot() model.Snapshot {
	e.t.Helper()
	r, ok := e.s.Open(e.user, e.ws)
	if !ok {
		e.t.Fatalf("nothing waits: %+v", e.s.Status(e.user, e.ws))
	}
	s, err := mstodo.Read(r)
	if err != nil {
		e.t.Fatal(err)
	}
	return s
}

func titles(s model.Snapshot) string {
	var out []string
	for _, t := range s.Tasks {
		out = append(out, t.Title)
	}
	return strings.Join(out, ",")
}

func TestReadsTheAccount(t *testing.T) {
	e := setup(t)
	if st := e.s.Status(e.user, e.ws); st.State != None {
		t.Fatalf("before: %+v", st)
	}
	e.signIn()
	if st := e.settled(); st.State != Ready || st.Tasks != 4 {
		t.Fatalf("%+v", st)
	}
	for range 2 { // the preview, then the import
		if got := titles(e.snapshot()); got != "a,b,c,d" {
			t.Fatalf("read %s", got)
		}
	}
	for _, p := range e.ms.Prefer() {
		if p != `outlook.timezone="UTC"` {
			t.Errorf("Prefer %q", p)
		}
	}
	if _, ok := e.s.Open(e.user, uuid.New()); ok {
		t.Error("another workspace reads it")
	}
	if _, ok := e.s.Open(uuid.New(), e.ws); ok {
		t.Error("another person reads it")
	}
	if st := e.s.Status(e.user, uuid.New()); st.State != None {
		t.Errorf("in another workspace: %+v", st)
	}
	e.s.Forget(e.user)
	if _, ok := e.s.Open(e.user, e.ws); ok || e.s.Status(e.user, e.ws).State != None {
		t.Error("not forgotten")
	}
	if e.logs.Len() != 0 {
		t.Errorf("logged %s", e.logs)
	}
}

// Flagged emails are never asked for; a list the plain answer left out, and one that cannot be read, are there.
func TestLists(t *testing.T) {
	e := setup(t)
	hidden, gone := list("x", "Hidden", "none"), list("g", "Gone", "none")
	e.ms.ChangedLists = append([]obj{{"id": "r", "@removed": obj{"reason": "deleted"}}, hidden, gone, list("f", "Flagged email", "flaggedEmails")}, e.ms.Lists...)
	e.ms.Tasks["x"] = []obj{todo("5", "e")}
	e.signIn()
	if st := e.settled(); st.State != Ready {
		t.Fatalf("%+v", st)
	}
	s := e.snapshot()
	if titles(s) != "a,b,c,d,e" || len(s.Containers) != 5 {
		t.Errorf("read %s of %+v", titles(s), s.Containers)
	}
	if len(s.Skips) != 1 || s.Skips[0].File != "Gone" || s.Skips[0].Code != model.CodeUnreadableList {
		t.Errorf("skips %+v", s.Skips)
	}
	for _, r := range e.ms.Requests() {
		if strings.Contains(r, "/lists/f/") {
			t.Errorf("flagged emails were read: %s", r)
		}
	}
}

func TestListsWithoutTheSecondAnswer(t *testing.T) {
	e := setup(t)
	e.ms.Fail("/delta", http.StatusBadRequest, "BadRequest", 0, 1)
	e.signIn()
	if st := e.settled(); st.State != Ready || titles(e.snapshot()) != "a,b,c,d" {
		t.Errorf("%+v", st)
	}
}

func TestBrokenPages(t *testing.T) {
	e := setup(t)
	e.ms.PageSize = 100
	e.ms.Tasks["d"] = []obj{todo("1", "a"), todo("2", "b"), todo("3", "c"), todo("4", "d"), todo("5", "e")}
	e.ms.Tasks["h"] = nil
	e.ms.Broken["2"], e.ms.Broken["5"] = true, true
	e.signIn()
	if st := e.settled(); st.State != Ready || st.Tasks != 5 {
		t.Fatalf("%+v", st)
	}
	s := e.snapshot()
	if titles(s) != "a,b,c,d,e" {
		t.Fatalf("read %s", titles(s))
	}
	for i, task := range s.Tasks {
		lost := len(task.Changes) == 1 && task.Changes[0].Code == model.CodeDetailsLost
		if lost != (i == 1 || i == 4) {
			t.Errorf("%s: %+v", task.Title, task.Changes)
		}
	}
}

func TestParsePage(t *testing.T) {
	for _, body := range []string{"", "[]", `{"value":5,`, `{"a":`, `{"a":1}x`, `{"value":[`, `{"value":["`, `{"value":[{`, `{"value":[{"id":`} {
		if p := parsePage([]byte(body)); p.whole || len(p.tasks) != 0 || p.partial != nil {
			t.Errorf("%s: %+v", body, p)
		}
	}
	p := parsePage([]byte(`{"@odata.context":"c","value":[{"id":"1"}, {"id":"2","links":[{"error":1}`))
	if p.whole || len(p.tasks) != 1 || string(p.partial) != `{"id":"2"}` {
		t.Errorf("tasks %s, partial %s", p.tasks, p.partial)
	}
	if p = parsePage([]byte(`{"value":[{"id":"1"}]`)); p.whole || len(p.tasks) != 1 || p.partial != nil {
		t.Errorf("only the end is missing: %+v", p)
	}
}

func TestRateLimitIsWaitedOut(t *testing.T) {
	e := setup(t)
	e.ms.Fail("/tasks", http.StatusTooManyRequests, "ApplicationThrottled", 7, 3)
	e.signIn()
	if st := e.settled(); st.State != Ready || st.Tasks != 4 {
		t.Errorf("%+v", st)
	}
}

func TestFailures(t *testing.T) {
	for _, c := range []struct {
		name   string
		script func(e *env)
		want   Reason
		logged bool
	}{
		{"the person said no", func(e *env) { e.ms.AuthError = "access_denied" }, Denied, false},
		{"the organization says no", func(e *env) { e.ms.AuthError = "consent_required" }, Refused, false},
		{"without the permission", func(e *env) { e.ms.Scope = "User.Read" }, ScopeMissing, false},
		{"our secret is wrong", func(e *env) { e.s.graph.ClientSecret = "old" }, Unavailable, true},
		{"no mailbox", func(e *env) { e.ms.Fail("/lists", http.StatusNotFound, "MailboxNotEnabledForRESTAPI", 0, 9) }, NoAccess, false},
		{"refused", func(e *env) { e.ms.Fail("/lists", http.StatusUnauthorized, "UnknownError", 0, 9) }, NoAccess, false},
		{"down", func(e *env) { e.ms.Fail("/tasks", http.StatusServiceUnavailable, "ServiceUnavailable", 0, 99) }, Unavailable, true},
		{"no list at all", func(e *env) { e.ms.Lists = []obj{} }, Unavailable, true},
		{"a list without an id", func(e *env) { e.ms.Lists = []obj{{"displayName": "x"}} }, Unavailable, true},
		{"too much", func(*env) { maxBytes = 300 }, TooLarge, false},
		{"too much already in the lists", func(e *env) { maxBytes, e.ms.Tasks["d"], e.ms.Tasks["h"] = 10, nil, nil }, TooLarge, false},
		{"too many tasks", func(*env) { maxTasks = 3 }, TooLarge, false},
		{"the lists are down", func(e *env) { e.ms.Fail("/lists", http.StatusServiceUnavailable, "ServiceUnavailable", 0, 99) }, Unavailable, true},
		{"the lists are no JSON", func(e *env) { e.ms.Raw = map[string]string{"/lists": "<html>"} }, Unavailable, true},
		{"the tasks are no JSON", func(e *env) { e.ms.Raw = map[string]string{"/tasks": "<html>"} }, Unavailable, true},
	} {
		t.Run(c.name, func(t *testing.T) {
			defer func(bytes, tasks int) { maxBytes, maxTasks = bytes, tasks }(maxBytes, maxTasks)
			e := setup(t)
			c.script(e)
			e.signIn()
			if st := e.settled(); st.State != Failed || st.Reason != c.want || st.Tasks != 0 {
				t.Errorf("%+v, want %s", st, c.want)
			}
			if _, ok := e.s.Open(e.user, e.ws); ok {
				t.Error("a part of the account can be imported")
			}
			if logged := e.logs.Len() > 0; logged != c.logged || strings.Contains(e.logs.String(), "example.com") || strings.Contains(e.logs.String(), "access-") {
				t.Errorf("log: %s", e.logs)
			}
		})
	}
}

// A return is good once, for the person who left, and a forged one spoils nothing.
func TestReturns(t *testing.T) {
	e := setup(t)
	q := e.ms.SignIn(t, e.s.Begin(e.user, e.ws))
	other := uuid.New()
	e.s.Finish(t.Context(), other, q.Get("state"), q.Get("code"), "")
	if st := e.s.Status(other, e.ws); st.State != Failed || st.Reason != Expired {
		t.Errorf("another person: %+v", st)
	}
	e.s.Finish(t.Context(), e.user, "forged", "code", "access_denied")
	if st := e.s.Status(e.user, e.ws); st.State != None {
		t.Errorf("a forged return: %+v", st)
	}
	e.s.Finish(t.Context(), e.user, q.Get("state"), q.Get("code"), "")
	if st := e.settled(); st.State != Ready {
		t.Fatalf("%+v", st)
	}
	e.s.Finish(t.Context(), e.user, q.Get("state"), q.Get("code"), "")
	e.s.Finish(t.Context(), e.user, "", "", "access_denied")
	if st := e.s.Status(e.user, e.ws); st.State != Ready {
		t.Errorf("the same return again: %+v", st)
	}
	// A code Microsoft no longer knows.
	q = e.ms.SignIn(t, e.s.Begin(e.user, e.ws))
	e.s.Finish(t.Context(), e.user, q.Get("state"), "old", "")
	if st := e.settled(); st.State != Failed || st.Reason != Expired {
		t.Errorf("an old code: %+v", st)
	}
}

func TestLeavingEndsTheRead(t *testing.T) {
	e := setup(t)
	e.ms.Hold = make(chan struct{})
	e.signIn()
	if st := e.s.Status(e.user, e.ws); st.State != Reading {
		t.Fatalf("%+v", st)
	}
	if _, ok := e.s.Open(e.user, e.ws); ok {
		t.Error("half an account can be imported")
	}
	e.s.Forget(e.user)
	for range 1000 { // the slot is free again
		if len(e.s.slots) == 0 {
			break
		}
		time.Sleep(5 * time.Millisecond)
	}
	if len(e.s.slots) != 0 || e.s.Status(e.user, e.ws).State != None || e.logs.Len() != 0 {
		t.Errorf("%d slots, %+v, log %s", len(e.s.slots), e.s.Status(e.user, e.ws), e.logs)
	}
}

func TestWaitsForASlot(t *testing.T) {
	e := setup(t)
	for range maxReading {
		e.s.slots <- struct{}{}
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := e.s.read(ctx, "", nil); !errors.Is(err, context.Canceled) {
		t.Errorf("left while waiting: %v", err)
	}
	e.signIn()
	time.Sleep(20 * time.Millisecond)
	if st := e.s.Status(e.user, e.ws); st.State != Reading || st.Tasks != 0 {
		t.Fatalf("%+v", st)
	}
	<-e.s.slots
	if st := e.settled(); st.State != Ready {
		t.Errorf("%+v", st)
	}
}

func TestForgottenAfterAWhile(t *testing.T) {
	e := setup(t)
	e.s.ttl = 30 * time.Millisecond
	e.signIn()
	for range 1000 {
		if e.s.Status(e.user, e.ws).State == None {
			return
		}
		time.Sleep(5 * time.Millisecond)
	}
	t.Error("still kept")
}
