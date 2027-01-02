//go:build integration

package lifeapi_test

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/google/uuid"

	"todopia/server/internal/sync/lifephotos"
)

func file(id uuid.UUID) string { return "/api/life/files/" + id.String() }

func (e *env) upload(id uuid.UUID, mime string, size int64) *httptest.ResponseRecorder {
	e.t.Helper()
	return e.do("POST", file(id), "application/json", fmt.Sprintf(`{"mime":%q,"size":%d}`, mime, size), origin, e.tok)
}

func (e *env) address(id uuid.UUID) *httptest.ResponseRecorder {
	e.t.Helper()
	return e.do("GET", file(id), "", "", "", e.tok)
}

// ask does a real request to the store at a presigned address.
func (e *env) ask(method, url string, headers map[string]string, body string) (status int, header http.Header, got string) {
	e.t.Helper()
	req, err := http.NewRequestWithContext(e.ctx, method, url, strings.NewReader(body))
	if err != nil {
		e.t.Fatal(err)
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		e.t.Fatal(err)
	}
	defer func() { _ = resp.Body.Close() }()
	b, err := io.ReadAll(resp.Body)
	if err != nil {
		e.t.Fatal(err)
	}
	return resp.StatusCode, resp.Header, string(b)
}

type presigned struct {
	URL     string            `json:"url"`
	Headers map[string]string `json:"headers"`
}

func read(t *testing.T, rec *httptest.ResponseRecorder) presigned {
	t.Helper()
	var p presigned
	if rec.Code != http.StatusOK {
		t.Fatalf("%d %s", rec.Code, rec.Body)
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &p); err != nil || p.URL == "" {
		t.Fatalf("no address in %s: %v", rec.Body, err)
	}
	return p
}

// A book goes to the store and comes back by presigned addresses, as a download of no type, and only to its owner.
func TestBookFile(t *testing.T) {
	t.Parallel()
	e := newEnv(t, nil)
	id := uuid.Must(uuid.NewV7())
	const body = "<FictionBook>a small book</FictionBook>"
	wantError(t, e.address(id), 404, "not_found")
	put := read(t, e.upload(id, "application/x-fictionbook+xml", int64(len(body))))
	// Reserved, the bytes still on their way: another device hears that there is nothing yet.
	wantError(t, e.address(id), 404, "not_found")
	if status, _, b := e.ask("PUT", put.URL, put.Headers, body); status != 200 {
		t.Fatalf("put: %d %s", status, b)
	}
	status, h, got := e.ask("GET", read(t, e.address(id)).URL, nil, "")
	if status != 200 || got != body {
		t.Fatalf("get: %d %q", status, got)
	}
	if h.Get("Content-Type") != "application/octet-stream" || h.Get("Content-Disposition") != "attachment" {
		t.Errorf("the store hands it out as %q, %q", h.Get("Content-Type"), h.Get("Content-Disposition"))
	}

	// An upload that broke off is begun anew and counts once.
	read(t, e.upload(id, "application/x-fictionbook+xml", int64(len(body))))
	if n := e.count(`SELECT count(*) FROM life_photo WHERE workspace_id = $1 AND size_bytes = $2`, e.ws, len(body)); n != 1 {
		t.Fatalf("rows = %d", n)
	}

	_, _, tok := e.newUser()
	wantError(t, e.do("GET", file(id), "", "", "", tok), 404, "not_found")
	wantError(t, e.do("POST", file(id), "application/json", `{"mime":"text/plain","size":5}`, origin, tok), 404, "not_found")
}

// A picture's route never answers for a book and the other way round, nor does one take the other's id.
func TestBookFilesAndPicturesStayApart(t *testing.T) {
	t.Parallel()
	e := newEnv(t, nil)
	book, picture := uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7())
	put := read(t, e.upload(book, "text/plain", 4))
	if status, _, _ := e.ask("PUT", put.URL, put.Headers, "text"); status != 200 {
		t.Fatalf("put: %d", status)
	}
	wantOK(t, e.put(picture, "image/png", png(20)))
	wantError(t, e.get(book), 404, "not_found")
	wantError(t, e.address(picture), 404, "not_found")
	wantError(t, e.upload(picture, "text/plain", 4), 404, "not_found")
	if rec := e.get(picture); rec.Code != 200 {
		t.Fatalf("the picture: %d", rec.Code)
	}
}

func TestBookFileRefusals(t *testing.T) {
	t.Parallel()
	e := newEnv(t, nil)
	id := uuid.Must(uuid.NewV7())
	wantError(t, e.do("POST", file(id), "application/json", `{"mime":"text/plain","size":5}`, origin, ""), 401, "unauthenticated")
	wantError(t, e.do("POST", file(id), "application/json", `{"mime":"text/plain","size":5}`, "https://evil.example", e.tok), 403, "forbidden_origin")
	wantError(t, e.do("POST", "/api/life/files/nonsense", "application/json", `{"mime":"text/plain","size":5}`, origin, e.tok), 404, "not_found")
	wantError(t, e.do("POST", file(id), "application/json", `{"mime":`, origin, e.tok), 400, "invalid_request")
	wantError(t, e.upload(id, "text/html", 5), 400, "invalid")
	wantError(t, e.upload(id, "image/png", 5), 400, "invalid")
	wantError(t, e.upload(id, "text/plain", 0), 400, "invalid")
	wantError(t, e.upload(id, "text/plain", lifephotos.MaxBook+1), 413, "too_large")
	wantOK(t, e.put(uuid.Must(uuid.NewV7()), "image/png", png(600)))
	wantError(t, e.upload(id, "text/plain", 401), 409, "quota_exceeded") // one quota with the pictures
	if n := e.count(`SELECT count(*) FROM life_photo WHERE mime = 'text/plain'`); n != 0 {
		t.Fatalf("a refused upload left %d rows", n)
	}
	if _, err := e.pool.Exec(e.ctx, `INSERT INTO entitlement (id, workspace_id, user_id, plan, access_until)
		VALUES ($2, $1, $2, 'trial', now() - interval '1 minute')`, e.ws, e.user); err != nil {
		t.Fatal(err)
	}
	wantError(t, e.upload(id, "text/plain", 5), 402, "payment_required")
}

// The largest book fits the column.
func TestBookFileLargest(t *testing.T) {
	t.Parallel()
	e := newEnv(t, nil)
	if _, err := e.pool.Exec(e.ctx, `UPDATE app_user SET storage_quota_bytes = $2 WHERE id = $1`, e.user, int64(1)<<30); err != nil {
		t.Fatal(err)
	}
	read(t, e.upload(uuid.Must(uuid.NewV7()), "application/pdf", lifephotos.MaxBook))
}
