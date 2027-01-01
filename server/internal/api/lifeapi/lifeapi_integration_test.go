//go:build integration

package lifeapi_test

import (
	"bytes"
	"context"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"os"
	"regexp"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"todopia/server/internal/api/lifeapi"
	"todopia/server/internal/api/router"
	"todopia/server/internal/identity/account"
	"todopia/server/internal/identity/emailcode"
	"todopia/server/internal/identity/grant"
	"todopia/server/internal/identity/session"
	"todopia/server/internal/platform/blob"
	"todopia/server/internal/platform/blob/blobtest"
	"todopia/server/internal/platform/db/dbtest"
	"todopia/server/internal/platform/db/q"
	"todopia/server/internal/platform/mail"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/platform/ratelimit"
	"todopia/server/internal/platform/rates"
	"todopia/server/internal/platform/safehttp"
	"todopia/server/internal/sync/attachments"
	"todopia/server/internal/sync/engine"
	"todopia/server/internal/sync/entity"
	"todopia/server/internal/sync/lifephotos"
)

func TestMain(m *testing.M) {
	code := dbtest.Main(m)
	blobtest.Stop()
	os.Exit(code)
}

const origin = "https://app.example"

type noPub struct{}

func (noPub) Publish(uuid.UUID, []*pb.Change) {}
func (noPub) Reset(uuid.UUID)                 {}

// flaky is the real store whose Put fails while down is set.
type flaky struct {
	*blob.Store
	down atomic.Bool
}

func (f *flaky) Put(ctx context.Context, key, mime string, body []byte) error {
	if f.down.Load() {
		return errors.New("the store is down")
	}
	return f.Store.Put(ctx, key, mime, body)
}

type env struct {
	t        *testing.T
	ctx      context.Context
	pool     *pgxpool.Pool
	eng      *engine.Engine
	sessions *session.Store
	store    *flaky
	h        http.Handler
	user, ws uuid.UUID
	tok      string
}

const quota = 1000

// newEnv serves the routes over a fresh database and bucket; mod changes the Deps before they are mounted.
func newEnv(t *testing.T, mod func(*lifeapi.Deps)) *env {
	t.Helper()
	pool := dbtest.Pool(t)
	s, err := blob.New(context.Background(), blobtest.Start(t))
	if err != nil {
		t.Fatal(err)
	}
	e := &env{t: t, ctx: context.Background(), pool: pool, store: &flaky{Store: s}, sessions: session.NewStore(pool, time.Now)}
	e.eng = engine.New(pool, entity.Default(entity.Options{StorageQuotaDefault: quota}), noPub{}, time.Now)
	d := lifeapi.Deps{Store: e.store, Photos: lifephotos.New(pool, entity.Quota{Default: quota, Paid: quota}, time.Now), DB: pool,
		Limits: ratelimit.New(time.Now), PublicOrigin: origin, Log: slog.New(slog.NewTextHandler(io.Discard, nil))}
	if mod != nil {
		mod(&d)
	}
	e.h = router.New(router.Deps{Sessions: e.sessions, Life: &d})
	e.user, e.ws, e.tok = e.newUser()
	return e
}

func (e *env) newUser() (user, ws uuid.UUID, tok string) {
	e.t.Helper()
	user = uuid.New()
	if _, err := q.New(e.pool).CreateUser(e.ctx, q.CreateUserParams{ID: pgtype.UUID{Bytes: user, Valid: true}, Email: user.String() + "@example.test"}); err != nil {
		e.t.Fatal(err)
	}
	ws, err := e.eng.CreatePersonalWorkspace(e.ctx, user)
	if err != nil {
		e.t.Fatal(err)
	}
	if tok, err = e.sessions.Create(e.ctx, user); err != nil {
		e.t.Fatal(err)
	}
	return user, ws, tok
}

func (e *env) do(method, path, mime, body, org, tok string) *httptest.ResponseRecorder {
	e.t.Helper()
	req := httptest.NewRequestWithContext(e.ctx, method, path, strings.NewReader(body))
	if mime != "" {
		req.Header.Set("Content-Type", mime)
	}
	if org != "" {
		req.Header.Set("Origin", org)
	}
	if tok != "" {
		req.AddCookie(&http.Cookie{Name: session.CookieName, Value: tok})
	}
	rec := httptest.NewRecorder()
	e.h.ServeHTTP(rec, req)
	return rec
}

func photo(id uuid.UUID) string { return "/api/life/photos/" + id.String() }

func (e *env) put(id uuid.UUID, mime, body string) *httptest.ResponseRecorder {
	e.t.Helper()
	return e.do("PUT", photo(id), mime, body, origin, e.tok)
}

func (e *env) get(id uuid.UUID) *httptest.ResponseRecorder {
	e.t.Helper()
	return e.do("GET", photo(id), "", "", "", e.tok)
}

func (e *env) fetch(url string) *httptest.ResponseRecorder {
	e.t.Helper()
	return e.do("POST", "/api/life/photos/fetch", "application/json", `{"url":"`+url+`"}`, origin, e.tok)
}

func (e *env) count(sql string, args ...any) int {
	e.t.Helper()
	var n int
	if err := e.pool.QueryRow(e.ctx, sql, args...).Scan(&n); err != nil {
		e.t.Fatal(err)
	}
	return n
}

func wantOK(t *testing.T, rec *httptest.ResponseRecorder) {
	t.Helper()
	if rec.Code != 200 || strings.TrimSpace(rec.Body.String()) != "{}" || rec.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("got %d %s %v, want 200 {}", rec.Code, rec.Body, rec.Header())
	}
}

func wantError(t *testing.T, rec *httptest.ResponseRecorder, status int, code string) {
	t.Helper()
	if rec.Code != status || strings.TrimSpace(rec.Body.String()) != `{"error":"`+code+`"}` {
		t.Fatalf("got %d %s, want %d %s", rec.Code, rec.Body, status, code)
	}
	if rec.Header().Get("Cache-Control") != "no-store" || rec.Header().Get("Content-Type") != "application/json" {
		t.Fatalf("error headers %v", rec.Header())
	}
}

// png and webp are picture bodies of n bytes.
func png(n int) string  { return "\x89PNG\r\n\x1a\n" + strings.Repeat("p", n-8) }
func webp(n int) string { return "RIFF\x00\x00\x00\x00WEBP" + strings.Repeat("w", n-12) }

func TestPutAndGet(t *testing.T) {
	t.Parallel()
	e := newEnv(t, nil)
	id := uuid.Must(uuid.NewV7())
	wantError(t, e.get(id), 404, "not_found")
	body := png(100)
	wantOK(t, e.put(id, "image/webp", body)) // the header's type is allowed but wrong: the bytes decide
	rec := e.get(id)
	if rec.Code != 200 || rec.Body.String() != body {
		t.Fatalf("get: %d, %d bytes", rec.Code, rec.Body.Len())
	}
	for k, v := range map[string]string{"Content-Type": "image/png", "Content-Length": "100", "Cache-Control": "private, max-age=31536000, immutable",
		"X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox", "Content-Disposition": "inline"} {
		if got := rec.Header().Get(k); got != v {
			t.Errorf("%s = %q, want %q", k, got, v)
		}
	}
	// A photo is immutable: the same id again is acknowledged and changes nothing.
	wantOK(t, e.put(id, "image/webp", webp(50)))
	if rec := e.get(id); rec.Body.String() != body {
		t.Fatal("a repeated put replaced the photo")
	}
	if n := e.count(`SELECT count(*) FROM life_photo WHERE workspace_id = $1 AND mime = 'image/png' AND size_bytes = 100`, e.ws); n != 1 {
		t.Fatalf("rows = %d", n)
	}

	// Another account neither reads it nor takes its id.
	_, _, tok := e.newUser()
	wantError(t, e.do("GET", photo(id), "", "", "", tok), 404, "not_found")
	wantError(t, e.do("PUT", photo(id), "image/png", png(20), origin, tok), 404, "not_found")
	if rec := e.get(id); rec.Body.String() != body {
		t.Fatal("another account changed the photo")
	}
}

func TestPutRefusals(t *testing.T) {
	t.Parallel()
	e := newEnv(t, nil)
	id := uuid.Must(uuid.NewV7())
	wantError(t, e.do("PUT", photo(id), "image/png", png(20), origin, ""), 401, "unauthenticated")
	wantError(t, e.do("PUT", photo(id), "image/png", png(20), "https://evil.example", e.tok), 403, "forbidden_origin")
	wantError(t, e.do("PUT", photo(id), "image/png", png(20), "", e.tok), 403, "forbidden_origin")
	wantError(t, e.do("PUT", "/api/life/photos/nonsense", "image/png", png(20), origin, e.tok), 404, "not_found")
	wantError(t, e.put(id, "", png(20)), 400, "invalid")
	wantError(t, e.put(id, "image/svg+xml", "<svg/>"), 400, "invalid")
	wantError(t, e.put(id, "image/png", `<svg xmlns="http://www.w3.org/2000/svg"/>`), 400, "invalid")
	wantError(t, e.put(id, "image/png", ""), 400, "invalid")
	wantError(t, e.put(id, "image/png", png(lifephotos.MaxSize+1)), 413, "too_large")
	if n := e.count(`SELECT count(*) FROM life_photo`); n != 0 {
		t.Fatalf("a refused put left %d rows", n)
	}
}

// The largest photo is stored: the route's limit is the column's.
func TestPutLargest(t *testing.T) {
	t.Parallel()
	e := newEnv(t, func(d *lifeapi.Deps) {
		d.Photos = lifephotos.New(d.DB.(*pgxpool.Pool), entity.Quota{Default: 1 << 30}, time.Now)
	})
	id := uuid.Must(uuid.NewV7())
	wantOK(t, e.put(id, "image/png", png(lifephotos.MaxSize)))
	if rec := e.get(id); rec.Code != 200 || rec.Body.Len() != lifephotos.MaxSize {
		t.Fatalf("get: %d, %d bytes", rec.Code, rec.Body.Len())
	}
}

// Photos and attachments share one quota, both ways.
func TestQuotaIsShared(t *testing.T) {
	t.Parallel()
	e := newEnv(t, nil)
	if _, err := e.pool.Exec(e.ctx, `WITH t AS (INSERT INTO task (id, workspace_id, list_id, title, sort_key)
			SELECT gen_random_uuid(), $1, id, 't', 'a' FROM list WHERE workspace_id = $1 RETURNING id)
		INSERT INTO attachment (id, workspace_id, task_id, kind, name, mime, size_bytes, referenced)
		SELECT gen_random_uuid(), $1, id, 'file', 'a.pdf', 'application/pdf', 600, true FROM t`, e.ws); err != nil {
		t.Fatal(err)
	}
	first, second := uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7())
	wantOK(t, e.put(first, "image/png", png(300)))
	wantError(t, e.put(second, "image/png", png(101)), 409, "quota_exceeded")
	if n := e.count(`SELECT count(*) FROM life_photo`); n != 1 {
		t.Fatalf("rows = %d: the refused photo left one", n)
	}
	used, _, err := entity.Storage(e.ctx, q.New(e.pool), e.user, entity.Quota{Default: quota}, time.Now())
	if err != nil || used != 900 {
		t.Fatalf("used = %d, %v; want 900", used, err)
	}
	wantOK(t, e.put(second, "image/png", png(100)))
}

// Without access (billing) a photo is refused, as any other edit; the stored ones stay readable.
func TestPutWithoutAccess(t *testing.T) {
	t.Parallel()
	e := newEnv(t, nil)
	stored := uuid.Must(uuid.NewV7())
	wantOK(t, e.put(stored, "image/png", png(20)))
	if _, err := e.pool.Exec(e.ctx, `INSERT INTO entitlement (id, workspace_id, user_id, plan, access_until)
		VALUES ($2, $1, $2, 'trial', now() - interval '1 minute')`, e.ws, e.user); err != nil {
		t.Fatal(err)
	}
	wantError(t, e.put(uuid.Must(uuid.NewV7()), "image/png", png(20)), 402, "payment_required")
	if rec := e.get(stored); rec.Code != 200 {
		t.Fatalf("get without access: %d %s", rec.Code, rec.Body)
	}
}

// An upload the store refused is finished by its retry, even with other bytes, and counts once.
func TestPutRetryAfterStoreFailure(t *testing.T) {
	t.Parallel()
	e := newEnv(t, nil)
	id := uuid.Must(uuid.NewV7())
	e.store.down.Store(true)
	wantError(t, e.put(id, "image/png", png(600)), 503, "unavailable")
	wantError(t, e.get(id), 404, "not_found")
	e.store.down.Store(false)
	wantOK(t, e.put(id, "image/webp", webp(700)))
	if rec := e.get(id); rec.Code != 200 || rec.Header().Get("Content-Type") != "image/webp" || rec.Body.Len() != 700 {
		t.Fatalf("get after the retry: %d %v", rec.Code, rec.Header())
	}
}

func TestPhotosOff(t *testing.T) {
	t.Parallel()
	e := newEnv(t, func(d *lifeapi.Deps) { d.Store = nil })
	id := uuid.Must(uuid.NewV7())
	wantError(t, e.put(id, "image/png", png(20)), 503, "attachments_off")
	wantError(t, e.get(id), 503, "attachments_off")
	wantError(t, e.fetch("https://example.com/a.png"), 503, "attachments_off")
}

// The guarded client: an address inside our network is never connected to, whatever name it goes by.
func TestFetchReachesPublicAddressesOnly(t *testing.T) {
	t.Parallel()
	e := newEnv(t, nil)
	var hits atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		hits.Add(1)
		_, _ = io.WriteString(w, png(20))
	}))
	defer srv.Close()
	port := srv.URL[strings.LastIndex(srv.URL, ":"):]
	for _, u := range []string{srv.URL + "/a.png", "http://localhost" + port + "/a.png", "http://10.0.0.1/a.png", "http://169.254.169.254/latest/meta-data"} {
		wantError(t, e.fetch(u), 422, "unreachable")
	}
	if n := hits.Load(); n != 0 {
		t.Fatalf("a loopback server was reached %d times", n)
	}
}

func TestFetch(t *testing.T) {
	t.Parallel()
	mux := http.NewServeMux()
	serve := func(path, mime, body string) {
		mux.HandleFunc(path, func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Content-Type", mime)
			_, _ = io.WriteString(w, body)
		})
	}
	serve("/cover", "text/html", webp(400)) // the bytes decide, not the header
	serve("/page", "image/png", "<!doctype html><script>alert(1)</script>")
	serve("/drawing.svg", "image/svg+xml", `<svg xmlns="http://www.w3.org/2000/svg"/>`)
	serve("/largest", "image/png", png(10<<20))
	serve("/huge", "image/png", png(10<<20+1))
	mux.HandleFunc("/plain-redirect", func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "http://"+r.Host+"/cover", http.StatusFound)
	})
	mux.HandleFunc("/slow", func(_ http.ResponseWriter, r *http.Request) { <-r.Context().Done() })
	srv := httptest.NewServer(mux)
	defer srv.Close()
	e := newEnv(t, func(d *lifeapi.Deps) {
		d.Fetch = safehttp.Client(safehttp.Options{Timeout: time.Second, Redirects: 2, Allow: func(a netip.Addr) bool { return a.IsLoopback() }})
	})

	rec := e.fetch(srv.URL + "/cover")
	if rec.Code != 200 || rec.Body.String() != webp(400) {
		t.Fatalf("fetch: %d, %d bytes", rec.Code, rec.Body.Len())
	}
	for k, v := range map[string]string{"Content-Type": "image/webp", "Content-Length": "400", "Cache-Control": "no-store",
		"X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox"} {
		if got := rec.Header().Get(k); got != v {
			t.Errorf("%s = %q, want %q", k, got, v)
		}
	}
	if rec := e.fetch(srv.URL + "/largest"); rec.Code != 200 || rec.Body.Len() != 10<<20 {
		t.Fatalf("largest: %d, %d bytes", rec.Code, rec.Body.Len())
	}
	wantError(t, e.fetch(srv.URL+"/huge"), 413, "too_large")
	wantError(t, e.fetch(srv.URL+"/page"), 422, "not_image")
	wantError(t, e.fetch(srv.URL+"/drawing.svg"), 422, "not_image")
	wantError(t, e.fetch(srv.URL+"/missing"), 422, "unreachable")
	wantError(t, e.fetch(srv.URL+"/plain-redirect"), 422, "unreachable") // a redirect goes to https only
	wantError(t, e.fetch(srv.URL+"/slow"), 422, "unreachable")
	for _, u := range []string{"", "a.png", "ftp://example.com/a.png", "file:///etc/passwd", "https://", "https://user:pw@example.com/a.png", "https://example.com/" + strings.Repeat("a", 4096)} {
		wantError(t, e.fetch(u), 400, "invalid")
	}
	path := "/api/life/photos/fetch"
	wantError(t, e.do("POST", path, "application/json", `{"link":"x"}`, origin, e.tok), 400, "invalid_request")
	wantError(t, e.do("POST", path, "application/json", `{"url":"https://example.com"}`, "https://evil.example", e.tok), 403, "forbidden_origin")
	wantError(t, e.do("POST", path, "application/json", `{"url":"https://example.com"}`, origin, ""), 401, "unauthenticated")
}

func TestFetchRateLimited(t *testing.T) {
	t.Parallel()
	e := newEnv(t, nil)
	for range 20 {
		wantError(t, e.fetch("nonsense"), 400, "invalid")
	}
	rec := e.fetch("nonsense")
	wantError(t, rec, 429, "rate_limited")
	if rec.Header().Get("Retry-After") == "" {
		t.Fatal("no Retry-After")
	}
}

type mailbox struct{ last mail.Message }

func (m *mailbox) Send(_ context.Context, msg mail.Message) error { m.last = msg; return nil }

type noSockets struct{}

func (noSockets) CloseSessions(uuid.UUID, []byte) int { return 0 }
func (noSockets) CloseSession([]byte) int             { return 0 }

// Deleting an account deletes its photos, rows and objects, and nobody else's.
func TestAccountDeletionTakesThePhotos(t *testing.T) {
	t.Parallel()
	e := newEnv(t, nil)
	mine, theirs := uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7())
	wantOK(t, e.put(mine, "image/png", png(20)))
	_, ws2, tok2 := e.newUser()
	if rec := e.do("PUT", photo(theirs), "image/png", png(20), origin, tok2); rec.Code != 200 {
		t.Fatalf("put: %d %s", rec.Code, rec.Body)
	}
	box := &mailbox{}
	svc := account.New(account.Deps{Pool: e.pool, Sessions: e.sessions, Grants: grant.NewStore(e.pool, time.Now), Codes: emailcode.New(e.pool, time.Now),
		Mail: box, Limits: ratelimit.New(time.Now), Sockets: noSockets{}, CreateWorkspace: e.eng.CreatePersonalWorkspaceTx, Log: slog.New(slog.NewTextHandler(io.Discard, nil))})
	if err := svc.RequestDelete(e.ctx, e.user); err != nil {
		t.Fatal(err)
	}
	code := regexp.MustCompile(`\d{3} \d{3}`).FindString(box.last.Subject)
	if err := svc.ConfirmDelete(e.ctx, e.user, code); err != nil {
		t.Fatal(err)
	}
	if n := e.count(`SELECT count(*) FROM life_photo WHERE workspace_id = $1`, e.ws); n != 0 {
		t.Fatalf("%d photo rows left", n)
	}
	if n, err := attachments.Sweep(e.ctx, e.pool, e.store, time.Now().Add(time.Second)); err != nil || n != 1 {
		t.Fatalf("sweep: %d, %v", n, err)
	}
	if _, err := e.store.Head(e.ctx, lifephotos.Key(e.ws, mine)); !errors.Is(err, blob.ErrNotFound) {
		t.Fatalf("the deleted account's object: %v", err)
	}
	body, _, err := e.store.Get(e.ctx, lifephotos.Key(ws2, theirs))
	if err != nil {
		t.Fatalf("the other account's object: %v", err)
	}
	defer func() { _ = body.Close() }()
	if b, err := io.ReadAll(body); err != nil || !bytes.Equal(b, []byte(png(20))) {
		t.Fatalf("the other account's photo: %d bytes, %v", len(b), err)
	}
}

type fakeRates struct {
	table rates.Table
	err   error
}

func (f fakeRates) Latest(context.Context) (rates.Table, error) { return f.table, f.err }

func (f fakeRates) On(_ context.Context, day string) (rates.Table, error) {
	if day == "soon" {
		return rates.Table{}, rates.ErrDay
	}
	return rates.Table{Date: day, Rates: map[string]float64{"USD": 1, "MDL": 17}}, f.err
}

func TestRates(t *testing.T) {
	get := func(e *env, tok string) *httptest.ResponseRecorder {
		return e.do("GET", "/api/life/rates", "", "", "", tok)
	}
	table := rates.Table{Date: "2027-01-01", Rates: map[string]float64{"USD": 1, "MDL": 18.7636}}
	e := newEnv(t, func(d *lifeapi.Deps) { d.Store, d.Rates = nil, fakeRates{table: table} }) // no store needed
	rec := get(e, e.tok)
	if want := `{"base":"USD","date":"2027-01-01","rates":{"MDL":18.7636,"USD":1}}`; rec.Code != http.StatusOK || strings.TrimSpace(rec.Body.String()) != want {
		t.Fatalf("%d %s", rec.Code, rec.Body)
	}
	if got := rec.Header().Get("Cache-Control"); got != "no-store" {
		t.Errorf("Cache-Control = %q", got)
	}
	if rec := get(e, ""); rec.Code != http.StatusUnauthorized {
		t.Errorf("signed out: %d", rec.Code)
	}
	past := e.do("GET", "/api/life/rates?date=2026-11-30", "", "", "", e.tok)
	if want := `{"base":"USD","date":"2026-11-30","rates":{"MDL":17,"USD":1}}`; past.Code != http.StatusOK || strings.TrimSpace(past.Body.String()) != want {
		t.Errorf("a past day: %d %s", past.Code, past.Body)
	}
	if rec := e.do("GET", "/api/life/rates?date=soon", "", "", "", e.tok); rec.Code != http.StatusBadRequest {
		t.Errorf("no day: %d %s", rec.Code, rec.Body)
	}
	for range 57 {
		get(e, e.tok)
	}
	if rec := get(e, e.tok); rec.Code != http.StatusTooManyRequests || rec.Header().Get("Retry-After") == "" {
		t.Errorf("over the limit: %d", rec.Code)
	}

	for want, source := range map[string]lifeapi.Rates{
		"unavailable": fakeRates{err: rates.ErrUnavailable},
		"rates_off":   fakeRates{err: rates.ErrOff},
	} {
		e := newEnv(t, func(d *lifeapi.Deps) { d.Rates = source })
		if rec := get(e, e.tok); rec.Code != http.StatusServiceUnavailable || !strings.Contains(rec.Body.String(), want) {
			t.Errorf("%s: %d %s", want, rec.Code, rec.Body)
		}
	}
	off := newEnv(t, nil)
	if rec := get(off, off.tok); rec.Code != http.StatusServiceUnavailable || !strings.Contains(rec.Body.String(), "rates_off") {
		t.Errorf("without a source: %d %s", rec.Code, rec.Body)
	}
}
