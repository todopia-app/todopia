//go:build integration

package importapi_test

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"mime/multipart"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/google/uuid"

	"todopia/server/internal/imports/model"
	"todopia/server/internal/imports/plan"
	"todopia/server/internal/imports/run"
	"todopia/server/internal/imports/todoist"
)

// The Todoist routes (spec docs/specs/2026-12-20-todoist-import-design.md §7): several named files
// in one request, each with its modification time.

const todoistCSV = "TYPE,CONTENT,PRIORITY,INDENT,DATE,DATE_LANG\ntask,Call,1,1,tomorrow,en\n"

// field is one multipart field; a file when it has a file name.
type field struct{ name, file, text string }

func todoistForm(t *testing.T, fields ...field) (body []byte, ctype string) {
	t.Helper()
	var b bytes.Buffer
	mw := multipart.NewWriter(&b)
	for _, f := range fields {
		var w io.Writer
		var err error
		if f.file != "" {
			w, err = mw.CreateFormFile(f.name, f.file)
		} else {
			w, err = mw.CreateFormField(f.name)
		}
		if err == nil {
			_, err = io.WriteString(w, f.text)
		}
		if err != nil {
			t.Fatal(err)
		}
	}
	if err := mw.Close(); err != nil {
		t.Fatal(err)
	}
	return b.Bytes(), mw.FormDataContentType()
}

// todoist posts the fields to the Todoist route with suffix ("" or "/preview").
func (e *env) todoist(suffix string, fields ...field) *httptest.ResponseRecorder {
	e.t.Helper()
	body, ctype := todoistForm(e.t, fields...)
	return e.do("POST", "/api/import/todoist"+suffix+wsQuery(e.ws), ctype, body, origin, e.tok)
}

// seen is a Runner that keeps the files it was given.
type seen struct {
	fake
	src   model.Source
	files []model.File
	text  []string
}

func (s *seen) PreviewFiles(_ context.Context, _, _ uuid.UUID, src model.Source, files []model.File) (plan.Summary, error) {
	s.src, s.files = src, files
	for _, f := range files {
		b, err := io.ReadAll(f)
		if err != nil {
			return plan.Summary{}, err
		}
		s.text = append(s.text, string(b))
	}
	return s.sum, s.err
}

func TestTodoistAPI(t *testing.T) {
	t.Parallel()
	made := field{name: "modified", text: fmt.Sprint(time.Date(2026, 12, 20, 12, 0, 0, 0, time.UTC).UnixMilli())}
	work := field{name: "file", file: "Work.csv", text: todoistCSV}

	t.Run("preview, import, again, undo", func(t *testing.T) {
		e := newEnv(t)
		sum := jsonBody[plan.Summary](t, e.todoist("/preview", made, work), 200)
		if sum.Rows != 1 || sum.Tasks.Open != 1 || len(sum.Lists) != 1 || sum.Lists[0].Name != "Work" || len(sum.Changes) != 1 ||
			sum.Changes[0].File != "Work" || sum.Changes[0].Detail != "tomorrow → 2026-12-21" {
			t.Fatalf("preview %+v", sum)
		}
		if e.count("task") != 0 {
			t.Fatal("a preview wrote")
		}
		ran := jsonBody[run.Run](t, e.todoist("", made, work), 200)
		if ran.Source != model.SourceTodoistFile || e.count("task") != 1 {
			t.Fatalf("run %+v", ran)
		}
		wantBody(t, e.todoist("/preview", made, work), 422, `{"error":"nothing_new","already_imported":1}`)
		wantError(t, e.todoist("", made, work), 422, "nothing_new")
		jsonBody[run.UndoResult](t, e.undo(ran.ID.String()), 200)
		if e.count("task") != 0 {
			t.Fatal("the undo left a task")
		}
	})

	t.Run("several files, each with its name and time", func(t *testing.T) {
		s := &seen{}
		e := newEnv(t, func(o *setup) { o.runner = s })
		rec := e.todoist("/preview", field{name: "note", text: "x"}, made, work, field{name: "file", file: "Home.csv", text: "h"},
			field{name: "modified", text: "soon"}, field{name: "file", file: "Inbox.csv", text: "i"})
		if rec.Code != 200 || s.src != model.SourceTodoistFile || len(s.files) != 3 {
			t.Fatalf("%d %s: %+v", rec.Code, rec.Body, s.files)
		}
		for i, want := range []struct {
			name, text string
			dated      bool
		}{{"Work.csv", todoistCSV, true}, {"Home.csv", "h", false}, {"Inbox.csv", "i", false}} {
			if f := s.files[i]; f.Name != want.name || s.text[i] != want.text || f.Modified.IsZero() == want.dated {
				t.Errorf("file %d: %s %q at %v", i, f.Name, s.text[i], f.Modified)
			}
		}
	})

	t.Run("not Todoist's, and too large", func(t *testing.T) {
		e := newEnv(t)
		for _, suffix := range []string{"/preview", ""} {
			wantError(t, e.todoist(suffix, field{name: "file", file: "a.csv", text: "a,b\n1,2\n"}), 422, "not_todoist")
			wantError(t, e.todoist(suffix, field{name: "file", file: "a.csv", text: string(bytes.Repeat([]byte("x"), 21<<20))}), 413, "too_large")
			wantError(t, e.todoist(suffix, field{name: "other", text: "x"}), 400, "no_file")
		}
		large := newEnv(t, func(o *setup) { o.runner = &fake{err: todoist.ErrTooLarge} })
		wantError(t, large.todoist("/preview", work), 413, "too_large")
		failing := newEnv(t, func(o *setup) { o.runner = &fake{err: errors.New("boom")} })
		wantError(t, failing.todoist("", work), 500, "import_failed")
	})

	t.Run("a body cut short is no upload, even after a whole file", func(t *testing.T) {
		s := &seen{}
		e := newEnv(t, func(o *setup) { o.runner = s })
		body, ctype := todoistForm(t, work, field{name: "file", file: "Home.csv", text: todoistCSV})
		inSecond := len(body) - bytes.LastIndex(body, []byte("Call")) // in the middle of the second file
		for _, cut := range []int{4, 10, inSecond} {
			rec := e.do("POST", "/api/import/todoist/preview"+wsQuery(e.ws), ctype, body[:len(body)-cut], origin, e.tok)
			wantError(t, rec, 400, "no_file")
		}
		wantError(t, e.do("POST", "/api/import/todoist/preview"+wsQuery(e.ws), "text/csv", []byte("x"), origin, e.tok), 400, "no_file")
		if s.files != nil {
			t.Fatal("a part of an upload was read")
		}
	})

	t.Run("the same checks as TickTick's", func(t *testing.T) {
		e := newEnv(t)
		body, ctype := todoistForm(t, work)
		for _, path := range []string{"/api/import/todoist/preview", "/api/import/todoist"} {
			wantError(t, e.do("POST", path+wsQuery(e.ws), ctype, body, origin, ""), 401, "unauthenticated")
			wantError(t, e.do("POST", path+wsQuery(e.ws), ctype, body, "https://evil.example", e.tok), 403, "forbidden_origin")
			wantError(t, e.do("POST", path+wsQuery(e.ows), ctype, body, origin, e.tok), 403, "forbidden")
		}
		ended := t0
		e.setAccessUntil(&ended)
		wantError(t, e.todoist("", work), 402, "payment_required")
		if rec := e.todoist("/preview", work); rec.Code != 200 {
			t.Fatalf("a preview needs no access: %d", rec.Code)
		}
	})

	t.Run("the hourly limit is shared with TickTick's", func(t *testing.T) {
		e := newEnv(t, withLimits)
		basic := fixture(t, "basic.csv")
		for range 3 {
			e.importFile(basic)
		}
		wantError(t, e.todoist("", work), 429, "rate_limited")
	})
}
