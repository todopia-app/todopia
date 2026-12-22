//go:build integration

package importapi_test

import (
	"context"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"time"

	"todopia/server/internal/imports/model"
	"todopia/server/internal/imports/plan"
	"todopia/server/internal/imports/pull"
	"todopia/server/internal/imports/run"
	"todopia/server/internal/platform/msgraph"
	"todopia/server/internal/platform/msgraph/msgraphtest"
)

// The Microsoft To Do routes (spec docs/specs/2026-12-20-microsoft-todo-import-design.md §6) against a stand-in Microsoft
// and the real database.

const todoPath = "/api/import/microsoft-todo"

type msEnv struct {
	*env
	ms *msgraphtest.Server
}

func newMicrosoft(t *testing.T, opts ...option) *msEnv {
	t.Helper()
	ms := msgraphtest.New(t)
	ms.Lists = []msgraphtest.Object{{"id": "d", "displayName": "Tasks", "wellknownListName": "defaultList"}, {"id": "h", "displayName": "Home", "wellknownListName": "none"}}
	task := func(id, title string) msgraphtest.Object {
		return msgraphtest.Object{"id": id, "title": title, "status": "notStarted", "createdDateTime": "2026-02-01T10:00:00Z"}
	}
	ms.Tasks["d"] = []msgraphtest.Object{task("1", "Milk"), task("2", "Bread"), task("3", "Eggs")}
	ms.Tasks["h"] = []msgraphtest.Object{task("4", "Windows")}
	graph := &msgraph.Client{HTTP: &http.Client{Timeout: 10 * time.Second}, ClientID: msgraphtest.ClientID, ClientSecret: msgraphtest.ClientSecret,
		AuthBase: ms.AuthBase(), GraphBase: ms.GraphBase(), Sleep: func(ctx context.Context, _ time.Duration) error { return ctx.Err() }}
	puller := pull.New(graph, origin+todoPath+"/callback", 0, slog.New(slog.DiscardHandler))
	return &msEnv{env: newEnv(t, append(opts, func(s *setup) { s.puller = puller })...), ms: ms}
}

func (e *msEnv) get(path string) (int, http.Header, string) {
	e.t.Helper()
	rec := e.do("GET", path, "", nil, "", e.tok)
	return rec.Code, rec.Header(), rec.Body.String()
}

// consent opens Microsoft's page and returns what it sends back.
func (e *msEnv) consent() url.Values {
	e.t.Helper()
	code, h, body := e.get(todoPath + "/connect" + wsQuery(e.ws))
	if code != http.StatusFound || h.Get("Cache-Control") != "no-store" {
		e.t.Fatalf("connect answered %d %s", code, body)
	}
	return e.ms.SignIn(e.t, h.Get("Location"))
}

func (e *msEnv) comeBack(q url.Values) {
	e.t.Helper()
	if code, h, body := e.get(todoPath + "/callback?" + q.Encode()); code != http.StatusFound || h.Get("Location") != "/app/settings#import=microsoft-todo" {
		e.t.Fatalf("the return answered %d %s, %s", code, h.Get("Location"), body)
	}
}

func (e *msEnv) status() pull.Status {
	e.t.Helper()
	for range 1000 {
		if st := jsonBody[pull.Status](e.t, e.do("GET", todoPath+"/status"+wsQuery(e.ws), "", nil, "", e.tok), 200); st.State != pull.Reading {
			return st
		}
		time.Sleep(5 * time.Millisecond)
	}
	e.t.Fatal("still reading")
	return pull.Status{}
}

func TestMicrosoftToDo(t *testing.T) {
	t.Parallel()
	e := newMicrosoft(t)
	if st := e.status(); st.State != pull.None {
		t.Fatalf("before: %+v", st)
	}
	wantError(t, e.do("POST", todoPath+"/preview"+wsQuery(e.ws), "", nil, origin, e.tok), 409, "not_connected")
	wantError(t, e.do("POST", todoPath+wsQuery(e.ws), "", nil, origin, e.tok), 409, "not_connected")

	read := func() {
		t.Helper()
		e.comeBack(e.consent())
		if st := e.status(); st.State != pull.Ready || st.Tasks != 4 {
			t.Fatalf("%+v", st)
		}
	}
	read()
	before := e.count("task")
	sum := jsonBody[plan.Summary](t, e.do("POST", todoPath+"/preview"+wsQuery(e.ws), "", nil, origin, e.tok), 200)
	if sum.Rows != 4 || sum.Tasks.Open != 4 || e.count("task") != before {
		t.Fatalf("preview %+v", sum)
	}
	ran := jsonBody[run.Run](t, e.do("POST", todoPath+wsQuery(e.ws), "", nil, origin, e.tok), 200)
	if ran.Source != model.SourceMicrosoftToDo || e.count("task") != before+4 {
		t.Fatalf("run %+v", ran)
	}
	if st := e.status(); st.State != pull.None {
		t.Errorf("kept after the import: %+v", st)
	}

	read() // again: nothing new
	wantBody(t, e.do("POST", todoPath+"/preview"+wsQuery(e.ws), "", nil, origin, e.tok), 422, `{"error":"nothing_new","already_imported":4}`)
	wantError(t, e.do("POST", todoPath+wsQuery(e.ws), "", nil, origin, e.tok), 422, "nothing_new")
	if rec := e.do("DELETE", todoPath+wsQuery(e.ws), "", nil, origin, e.tok); rec.Code != http.StatusNoContent || e.status().State != pull.None {
		t.Errorf("leaving answered %d", rec.Code)
	}

	if res := jsonBody[run.UndoResult](t, e.undo(ran.ID.String()), 200); res.Tasks != 4 || e.count("task") != before {
		t.Errorf("undo %+v", res)
	}
	read()
	if sum := jsonBody[plan.Summary](t, e.do("POST", todoPath+"/preview"+wsQuery(e.ws), "", nil, origin, e.tok), 200); sum.Tasks.Open != 4 {
		t.Errorf("after the undo: %+v", sum)
	}
}

func TestMicrosoftToDoRefused(t *testing.T) {
	t.Parallel()
	e := newMicrosoft(t)
	e.ms.AuthError = "access_denied"
	e.comeBack(e.consent())
	if st := e.status(); st.State != pull.Failed || st.Reason != pull.Denied {
		t.Errorf("%+v", st)
	}
	e.ms.AuthError = ""
	q := e.consent()
	// A signed-out browser and another person get nothing of it.
	if rec := e.do("GET", todoPath+"/callback?"+q.Encode(), "", nil, "", ""); rec.Code != http.StatusFound {
		t.Errorf("signed out: %d", rec.Code)
	}
	e.do("GET", todoPath+"/callback?"+q.Encode(), "", nil, "", e.otherTok)
	if st := jsonBody[pull.Status](t, e.do("GET", todoPath+"/status"+wsQuery(e.ows), "", nil, "", e.otherTok), 200); st.State != pull.Failed || st.Reason != pull.Expired {
		t.Errorf("another person: %+v", st)
	}
	e.comeBack(q)
	if st := e.status(); st.State != pull.Ready {
		t.Errorf("the person themself: %+v", st)
	}
}

func TestMicrosoftToDoGuards(t *testing.T) {
	t.Parallel()
	e := newMicrosoft(t)
	for _, r := range []struct{ method, path string }{{"GET", "/status"}, {"GET", "/connect"}, {"POST", "/preview"}, {"POST", ""}, {"DELETE", ""}} {
		wantError(t, e.do(r.method, todoPath+r.path+wsQuery(e.ws), "", nil, origin, ""), 401, "unauthenticated")
		wantError(t, e.do(r.method, todoPath+r.path+wsQuery(e.ows), "", nil, origin, e.tok), 403, "forbidden")
		if r.method != "GET" {
			wantError(t, e.do(r.method, todoPath+r.path+wsQuery(e.ws), "", nil, "https://evil.example", e.tok), 403, "forbidden_origin")
		}
	}
	ended := t0
	e.setAccessUntil(&ended)
	for _, r := range []struct{ method, path string }{{"GET", "/connect"}, {"POST", ""}} {
		wantError(t, e.do(r.method, todoPath+r.path+wsQuery(e.ws), "", nil, origin, e.tok), 402, "payment_required")
	}
}

func TestMicrosoftToDoLimits(t *testing.T) {
	t.Parallel()
	e := newMicrosoft(t, withLimits)
	for range 10 {
		e.consent()
	}
	if rec := e.do("GET", todoPath+"/connect"+wsQuery(e.ws), "", nil, "", e.tok); rec.Code != http.StatusTooManyRequests {
		t.Errorf("the 11th sign-in of an hour: %d", rec.Code)
	}
	for range 20 {
		e.comeBack(url.Values{"state": {"x"}})
	}
	if rec := e.do("GET", todoPath+"/callback?state=x", "", nil, "", e.tok); rec.Code != http.StatusTooManyRequests {
		t.Errorf("the 21st return of an hour: %d", rec.Code)
	}
}

// Without an app registered with Microsoft the screen learns that it is off, and nothing else answers.
func TestMicrosoftToDoOff(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	wantBody(t, e.do("GET", todoPath+"/status"+wsQuery(e.ws), "", nil, "", e.tok), 200, `{"state":"off"}`)
	for _, r := range []struct{ method, path string }{{"GET", "/connect"}, {"GET", "/callback"}, {"POST", "/preview"}, {"POST", ""}} {
		rec := e.do(r.method, todoPath+r.path+wsQuery(e.ws), "", nil, origin, e.tok)
		if rec.Code != http.StatusServiceUnavailable || !strings.Contains(rec.Body.String(), "microsoft_off") {
			t.Errorf("%s %s: %d %s", r.method, r.path, rec.Code, rec.Body)
		}
	}
	if rec := e.do("DELETE", todoPath+wsQuery(e.ws), "", nil, origin, e.tok); rec.Code != http.StatusNoContent {
		t.Errorf("leaving: %d", rec.Code)
	}
}
