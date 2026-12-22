//go:build integration

package attachmentapi_test

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/protobuf/types/known/fieldmaskpb"

	"todopia/server/internal/api/attachmentapi"
	"todopia/server/internal/api/router"
	"todopia/server/internal/identity/session"
	"todopia/server/internal/platform/blob"
	"todopia/server/internal/platform/blob/blobtest"
	"todopia/server/internal/platform/db/dbtest"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/platform/ratelimit"
	"todopia/server/internal/sync/attachments"
	"todopia/server/internal/sync/engine"
	"todopia/server/internal/sync/entity"
)

func TestMain(m *testing.M) {
	code := dbtest.Main(m)
	blobtest.Stop()
	os.Exit(code)
}

const origin = "https://app.example"

type clock struct {
	mu sync.Mutex
	t  time.Time
}

func (c *clock) now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.t
}

func (c *clock) advance(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.t = c.t.Add(d)
}

// recPub records every published change.
type recPub struct {
	mu  sync.Mutex
	chs []*pb.Change
}

func (p *recPub) Publish(_ uuid.UUID, chs []*pb.Change) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.chs = append(p.chs, chs...)
}

func (*recPub) Reset(uuid.UUID) {}

// last returns the last published change of the attachment id (nil when none).
func (p *recPub) last(id uuid.UUID) *pb.Change {
	p.mu.Lock()
	defer p.mu.Unlock()
	for i := len(p.chs) - 1; i >= 0; i-- {
		if p.chs[i].Entity == pb.EntityKind_ENTITY_KIND_ATTACHMENT && p.chs[i].EntityId == id.String() {
			return p.chs[i]
		}
	}
	return nil
}

// logBuf collects the server log.
type logBuf struct {
	mu sync.Mutex
	b  bytes.Buffer
}

func (l *logBuf) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.b.Write(p)
}

func (l *logBuf) String() string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.b.String()
}

type env struct {
	t     *testing.T
	ctx   context.Context
	pool  *pgxpool.Pool
	eng   *engine.Engine
	clk   *clock
	pub   *recPub
	store *blob.Store
	h     http.Handler
	logs  *logBuf
	// The signed-in user, their personal workspace, a task of it and the session cookie value.
	user, ws, task uuid.UUID
	tok            string
	sessions       *session.Store
}

// newEnv serves the attachment routes over a fresh database, the real engine and a fresh bucket of the
// stand-in; cfg replaces the bucket's config when non-nil, off turns attachments off (no store).
func newEnv(t *testing.T, cfg *blob.Config, off bool) *env {
	t.Helper()
	if off {
		return newEnvWith(t, nil, true)
	}
	if cfg == nil {
		c := blobtest.Start(t)
		cfg = &c
	}
	s, err := blob.New(context.Background(), *cfg)
	if err != nil {
		t.Fatal(err)
	}
	e := newEnvWith(t, s, true)
	e.store = s
	return e
}

// newEnvWith serves the routes on store (nil = attachments off), with the rate limits when limits.
func newEnvWith(t *testing.T, store attachmentapi.Store, limits bool) *env {
	t.Helper()
	pool := dbtest.Pool(t)
	e := &env{t: t, ctx: context.Background(), pool: pool, clk: &clock{t: time.Now().UTC().Truncate(time.Microsecond)}, pub: &recPub{}, logs: &logBuf{}}
	e.eng = engine.New(pool, entity.Default(entity.Options{StorageQuotaDefault: 1 << 30}), e.pub, e.clk.now)
	e.sessions = session.NewStore(pool, e.clk.now)
	d := &attachmentapi.Deps{
		Store: store, Uploads: attachments.NewUploads(pool, e.eng, entity.Quota{Default: 1 << 30, Paid: 10 << 30}, e.clk.now),
		DB: pool, Now: e.clk.now,
		PublicOrigin: origin, Log: slog.New(slog.NewTextHandler(e.logs, nil)),
	}
	if limits {
		d.Limits = ratelimit.New(e.clk.now)
	}
	e.h = router.New(router.Deps{Sessions: e.sessions, Attachments: d})
	e.user, e.ws, e.task, e.tok = e.newUser()
	return e
}

func pgUUID(u uuid.UUID) pgtype.UUID { return pgtype.UUID{Bytes: u, Valid: true} }

// newUser creates a user with a personal workspace, a task in its Inbox and a session.
func (e *env) newUser() (user, ws, task uuid.UUID, tok string) {
	e.t.Helper()
	user = uuid.New()
	if _, err := q.New(e.pool).CreateUser(e.ctx, q.CreateUserParams{ID: pgUUID(user), Email: user.String() + "@example.test"}); err != nil {
		e.t.Fatal(err)
	}
	ws, err := e.eng.CreatePersonalWorkspace(e.ctx, user)
	if err != nil {
		e.t.Fatal(err)
	}
	snap, err := e.eng.Bootstrap(e.ctx, ws)
	if err != nil {
		e.t.Fatal(err)
	}
	var inbox string
	for _, l := range snap.Lists {
		if l.Kind == pb.ListKind_LIST_KIND_INBOX {
			inbox = l.Id
		}
	}
	task = uuid.New()
	e.apply(user, ws, &pb.Mutation{
		ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_TASK, Id: task.String(), Op: pb.Op_OP_CREATE,
		Mask: &fieldmaskpb.FieldMask{Paths: []string{"list_id", "title", "status", "sort_key", "schedule_kind"}},
		Patch: &pb.Mutation_Task{Task: &pb.Task{ListId: inbox, Title: "t", Status: pb.TaskStatus_TASK_STATUS_TODO,
			SortKey: "a1", ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_NONE}},
	})
	if tok, err = e.sessions.Create(e.ctx, user); err != nil {
		e.t.Fatal(err)
	}
	return user, ws, task, tok
}

func (e *env) apply(user, ws uuid.UUID, muts ...*pb.Mutation) {
	e.t.Helper()
	res, err := e.eng.Apply(e.ctx, ws, user, muts)
	if err != nil {
		e.t.Fatal(err)
	}
	for _, r := range res {
		if r.GetAck() == nil {
			e.t.Fatalf("apply: %v", r)
		}
	}
}

// att creates a pending attachment of the signed-in user's task.
func (e *env) att(kind pb.AttachmentKind, mime, name string, size int) uuid.UUID {
	e.t.Helper()
	id := uuid.Must(uuid.NewV7())
	a := &pb.Attachment{TaskId: e.task.String(), Kind: kind, Name: name, Mime: mime, SizeBytes: uint64(size)}
	paths := []string{"task_id", "kind", "name", "mime", "size_bytes"}
	if kind == pb.AttachmentKind_ATTACHMENT_KIND_AUDIO {
		a.DurationMs = 1000
		paths = append(paths, "duration_ms")
	}
	e.apply(e.user, e.ws, &pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_ATTACHMENT, Id: id.String(),
		Op: pb.Op_OP_CREATE, Mask: &fieldmaskpb.FieldMask{Paths: paths}, Patch: &pb.Mutation_Attachment{Attachment: a}})
	return id
}

// do sends a request with the given Origin ("" = none) and session token ("" = none).
func (e *env) do(method, path, body, org, tok string) *httptest.ResponseRecorder {
	e.t.Helper()
	req := httptest.NewRequestWithContext(e.ctx, method, path, strings.NewReader(body))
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

func (e *env) post(path, body string) *httptest.ResponseRecorder {
	e.t.Helper()
	return e.do("POST", path, body, origin, e.tok)
}

func (e *env) get(path string) *httptest.ResponseRecorder {
	e.t.Helper()
	return e.do("GET", path, "", "", e.tok)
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

type presigned struct {
	URL     string            `json:"url"`
	Headers map[string]string `json:"headers"`
}

type presignBody struct {
	Original *presigned `json:"original"`
	Preview  *presigned `json:"preview"`
}

func (e *env) presign(id uuid.UUID, body string) presignBody {
	e.t.Helper()
	rec := e.post("/api/attachments/"+id.String()+"/presign", body)
	if rec.Code != 200 || rec.Header().Get("Cache-Control") != "no-store" {
		e.t.Fatalf("presign: %d %s %v", rec.Code, rec.Body, rec.Header())
	}
	var b presignBody
	if err := json.Unmarshal(rec.Body.Bytes(), &b); err != nil {
		e.t.Fatal(err)
	}
	return b
}

// put sends body to a presigned URL with its headers and returns the status.
func (e *env) put(p *presigned, body []byte) int {
	e.t.Helper()
	req, err := http.NewRequestWithContext(e.ctx, "PUT", p.URL, bytes.NewReader(body))
	if err != nil {
		e.t.Fatal(err)
	}
	for k, v := range p.Headers {
		req.Header.Set(k, v)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		e.t.Fatal(err)
	}
	_, _ = io.Copy(io.Discard, resp.Body)
	_ = resp.Body.Close()
	return resp.StatusCode
}

func (e *env) outbox(prefix string) []time.Time {
	e.t.Helper()
	rows, err := e.pool.Query(e.ctx, `SELECT not_before FROM blob_deletion WHERE prefix = $1 ORDER BY not_before`, prefix)
	if err != nil {
		e.t.Fatal(err)
	}
	defer rows.Close()
	var out []time.Time
	for rows.Next() {
		var t time.Time
		if err := rows.Scan(&t); err != nil {
			e.t.Fatal(err)
		}
		out = append(out, t)
	}
	return out
}

func (e *env) prefix(id uuid.UUID) string { return "ws/" + e.ws.String() + "/" + id.String() + "/" }

const image = pb.AttachmentKind_ATTACHMENT_KIND_IMAGE

// upload presigns and uploads an image's original (and a preview when previewSize > 0).
func (e *env) upload(id uuid.UUID, original []byte, previewMime string, preview []byte) {
	e.t.Helper()
	body := `{"preview":null}`
	if len(preview) > 0 {
		body = `{"preview":{"mime":"` + previewMime + `","size":` + strconv.Itoa(len(preview)) + `}}`
	}
	p := e.presign(id, body)
	if st := e.put(p.Original, original); st != 200 {
		e.t.Fatalf("PUT original = %d", st)
	}
	if len(preview) > 0 {
		if st := e.put(p.Preview, preview); st != 200 {
			e.t.Fatalf("PUT preview = %d", st)
		}
	}
}

// A12: two URLs signing the type and the length; a PUT of the exact bytes succeeds, one byte more fails.
func TestPresign(t *testing.T) {
	t.Parallel()
	e := newEnv(t, nil, false)
	original := bytes.Repeat([]byte("o"), 1000)
	id := e.att(image, "image/png", "shot.png", len(original))
	p := e.presign(id, `{"preview":{"mime":"image/webp","size":100}}`)
	if p.Original == nil || p.Preview == nil || p.Original.URL == p.Preview.URL {
		t.Fatalf("presign = %+v", p)
	}
	if len(p.Original.Headers) != 1 || p.Original.Headers["Content-Type"] != "image/png" || p.Preview.Headers["Content-Type"] != "image/webp" {
		t.Fatalf("headers original %v preview %v", p.Original.Headers, p.Preview.Headers)
	}
	for _, u := range []string{p.Original.URL, p.Preview.URL} {
		pu, err := url.Parse(u)
		if err != nil {
			t.Fatal(err)
		}
		if !strings.Contains(pu.Query().Get("X-Amz-SignedHeaders"), "content-length") || pu.Query().Get("X-Amz-Expires") != "3600" {
			t.Fatalf("URL %s does not sign the length for 1 h", u)
		}
	}
	if !strings.HasSuffix(strings.SplitN(p.Original.URL, "?", 2)[0], e.prefix(id)+"o") ||
		!strings.HasSuffix(strings.SplitN(p.Preview.URL, "?", 2)[0], e.prefix(id)+"p") {
		t.Fatalf("keys: %s %s", p.Original.URL, p.Preview.URL)
	}
	if st := e.put(p.Original, append(append([]byte(nil), original...), 'x')); st < 400 {
		t.Fatalf("PUT one byte longer = %d, want refused", st)
	}
	if st := e.put(p.Original, original); st != 200 {
		t.Fatalf("PUT exact = %d", st)
	}
	if st := e.put(p.Preview, bytes.Repeat([]byte("p"), 100)); st != 200 {
		t.Fatalf("PUT preview = %d", st)
	}
	// No preview: null.
	id2 := e.att(pb.AttachmentKind_ATTACHMENT_KIND_FILE, "application/pdf", "a.pdf", 10)
	if p := e.presign(id2, `{"preview":null}`); p.Original == nil || p.Preview != nil {
		t.Fatalf("presign without preview = %+v", p)
	}
	if p := e.presign(id2, `{}`); p.Original == nil || p.Preview != nil {
		t.Fatalf("presign with an empty body = %+v", p)
	}
}

func TestPresignRefusals(t *testing.T) {
	t.Parallel()
	e := newEnv(t, nil, false)
	id := e.att(image, "image/png", "shot.png", 10)
	for name, body := range map[string]string{
		"preview 33 MB":      `{"preview":{"mime":"image/webp","size":34603008}}`,
		"preview text/html":  `{"preview":{"mime":"text/html","size":100}}`,
		"preview size 0":     `{"preview":{"mime":"image/webp","size":0}}`,
		"preview size -1":    `{"preview":{"mime":"image/webp","size":-1}}`,
		"preview mime empty": `{"preview":{"mime":"","size":10}}`,
	} {
		t.Run(name, func(t *testing.T) {
			wantError(t, e.post("/api/attachments/"+id.String()+"/presign", body), 400, "invalid")
		})
	}
	file := e.att(pb.AttachmentKind_ATTACHMENT_KIND_FILE, "application/pdf", "a.pdf", 10)
	wantError(t, e.post("/api/attachments/"+file.String()+"/presign", `{"preview":{"mime":"image/webp","size":10}}`), 400, "invalid")
	for _, body := range []string{`{"preview":{"mime":"image/webp","size":"1"}}`, `{"extra":1}`, `not json`, `{}{}`} {
		wantError(t, e.post("/api/attachments/"+id.String()+"/presign", body), 400, "invalid_request")
	}

	// A ready row: 409.
	e.upload(id, bytes.Repeat([]byte("o"), 10), "", nil)
	if rec := e.post("/api/attachments/"+id.String()+"/complete", `{"preview_mime":"","width":0,"height":0}`); rec.Code != 200 {
		t.Fatalf("complete: %d %s", rec.Code, rec.Body)
	}
	wantError(t, e.post("/api/attachments/"+id.String()+"/presign", `{"preview":null}`), 409, "already_uploaded")

	// A missing id: 404 and its prefix in the user's workspace queued once, two hours from now (A10).
	missing := uuid.Must(uuid.NewV7())
	wantError(t, e.post("/api/attachments/"+missing.String()+"/presign", `{"preview":null}`), 404, "not_found")
	wantError(t, e.post("/api/attachments/"+missing.String()+"/presign", `{"preview":null}`), 404, "not_found")
	got := e.outbox(e.prefix(missing))
	if len(got) != 1 || !got[0].Equal(e.clk.now().Add(2*time.Hour)) {
		t.Fatalf("outbox %v, want one pass at now + 2 h", got)
	}
	// An hour later a pass two hours out is still due later than every URL issued so far: no second row.
	e.clk.advance(59 * time.Minute)
	wantError(t, e.post("/api/attachments/"+missing.String()+"/presign", `{"preview":null}`), 404, "not_found")
	if got := e.outbox(e.prefix(missing)); len(got) != 1 {
		t.Fatalf("outbox after 59 min %v, want still one", got)
	}
	e.clk.advance(2 * time.Minute)
	wantError(t, e.post("/api/attachments/"+missing.String()+"/presign", `{"preview":null}`), 404, "not_found")
	if got := e.outbox(e.prefix(missing)); len(got) != 2 {
		t.Fatalf("outbox after 61 min %v, want a second pass", got)
	}
	// Not a UUID: 404, nothing queued.
	wantError(t, e.post("/api/attachments/not-a-uuid/presign", `{"preview":null}`), 404, "not_found")
}

// A11: complete HEADs both objects; missing or wrong size → 409; then ready with the preview fields and
// the dimensions, as a change every client sees; twice → 200.
func TestComplete(t *testing.T) {
	t.Parallel()
	e := newEnv(t, nil, false)
	original, preview := bytes.Repeat([]byte("o"), 1000), bytes.Repeat([]byte("p"), 120)
	id := e.att(image, "image/png", "shot.png", len(original))
	path := "/api/attachments/" + id.String() + "/complete"
	body := `{"preview_mime":"image/webp","width":1600,"height":900}`

	wantError(t, e.post(path, body), 409, "not_uploaded")
	p := e.presign(id, `{"preview":{"mime":"image/webp","size":120}}`)
	if st := e.put(p.Original, original); st != 200 {
		t.Fatalf("PUT original = %d", st)
	}
	wantError(t, e.post(path, body), 409, "not_uploaded") // the preview is not there yet
	if st := e.put(p.Preview, preview); st != 200 {
		t.Fatalf("PUT preview = %d", st)
	}
	rec := e.post(path, body)
	if rec.Code != 200 || strings.TrimSpace(rec.Body.String()) != `{}` || rec.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("complete: %d %s %v", rec.Code, rec.Body, rec.Header())
	}
	c := e.pub.last(id)
	a := c.GetAttachment()
	if c.Op != pb.Op_OP_UPDATE || a.GetUploadState() != pb.UploadState_UPLOAD_STATE_READY || a.GetPreviewMime() != "image/webp" ||
		a.GetPreviewBytes() != 120 || a.GetWidth() != 1600 || a.GetHeight() != 900 {
		t.Fatalf("change = %v", c)
	}
	n := len(e.pub.chs)
	if rec := e.post(path, body); rec.Code != 200 || strings.TrimSpace(rec.Body.String()) != `{}` {
		t.Fatalf("complete twice: %d %s", rec.Code, rec.Body)
	}
	if len(e.pub.chs) != n {
		t.Fatalf("a second complete published a change")
	}

	// The original of the wrong size (an object put under another length): 409.
	id2 := e.att(pb.AttachmentKind_ATTACHMENT_KIND_FILE, "application/pdf", "a.pdf", 50)
	orig2, _, _ := keys(e.ws, id2)
	short, err := e.store.PresignPut(e.ctx, orig2, "application/pdf", 49, time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	if st := e.put(&presigned{URL: short.URL, Headers: short.Headers}, bytes.Repeat([]byte("x"), 49)); st != 200 {
		t.Fatalf("PUT short = %d", st)
	}
	wantError(t, e.post("/api/attachments/"+id2.String()+"/complete", `{"preview_mime":"","width":0,"height":0}`), 409, "not_uploaded")

	// Rejections of the planner: dimensions on a file, a preview mime outside the allow-list.
	id3 := e.att(pb.AttachmentKind_ATTACHMENT_KIND_FILE, "application/pdf", "b.pdf", 10)
	e.upload(id3, bytes.Repeat([]byte("x"), 10), "", nil)
	wantError(t, e.post("/api/attachments/"+id3.String()+"/complete", `{"preview_mime":"","width":10,"height":10}`), 400, "invalid")
	wantError(t, e.post("/api/attachments/"+id3.String()+"/complete", `{"preview_mime":"text/html","width":0,"height":0}`), 400, "invalid")
	wantError(t, e.post("/api/attachments/"+id3.String()+"/complete", `{"preview_mime":1}`), 400, "invalid_request")

	// A missing id: 404, prefix queued.
	missing := uuid.Must(uuid.NewV7())
	wantError(t, e.post("/api/attachments/"+missing.String()+"/complete", body), 404, "not_found")
	if got := e.outbox(e.prefix(missing)); len(got) != 1 {
		t.Fatalf("outbox %v", got)
	}
}

// headHook runs before once, ahead of the next Head of the store it wraps (a purge between the lookup and the complete).
type headHook struct {
	attachmentapi.Store
	before func()
}

func (h *headHook) Head(ctx context.Context, key string) (int64, error) {
	if f := h.before; f != nil {
		h.before = nil
		f()
	}
	return h.Store.Head(ctx, key)
}

// The task is deleted forever while its upload is between the PUT and complete (final review, M4): the row
// is gone when complete applies, so it answers 404 not_found, and the client drops the bytes it kept.
func TestCompleteRowPurgedMidway(t *testing.T) {
	t.Parallel()
	c := blobtest.Start(t)
	s, err := blob.New(context.Background(), c)
	if err != nil {
		t.Fatal(err)
	}
	hook := &headHook{Store: s}
	e := newEnvWith(t, hook, true)
	e.store = s
	id := e.att(pb.AttachmentKind_ATTACHMENT_KIND_FILE, "application/pdf", "a.pdf", 10)
	e.upload(id, bytes.Repeat([]byte("x"), 10), "", nil)
	hook.before = func() {
		purge := &pb.Mutation{Entity: pb.EntityKind_ENTITY_KIND_ATTACHMENT, Id: id.String(), Op: pb.Op_OP_PURGE}
		if err := e.eng.ApplySystem(e.ctx, e.ws, []*pb.Mutation{purge}); err != nil {
			t.Errorf("purge: %v", err)
		}
	}
	wantError(t, e.post("/api/attachments/"+id.String()+"/complete", `{"preview_mime":"","width":0,"height":0}`), 404, "not_found")
}

// keys mirrors planner/attachment.Keys (the test checks the wire, not the helper).
func keys(ws, id uuid.UUID) (original, preview, prefix string) {
	prefix = "ws/" + ws.String() + "/" + id.String() + "/"
	return prefix + "o", prefix + "p", prefix
}

// A14: the original as its own preview (preview_mime = the original's mime, no preview object) is
// ready with preview_bytes 0, and the preview URL streams the original.
func TestCompleteOriginalAsPreview(t *testing.T) {
	t.Parallel()
	e := newEnv(t, nil, false)
	original := []byte("\x89PNG small screenshot")
	id := e.att(image, "image/png", "small.png", len(original))
	e.upload(id, original, "", nil)
	if rec := e.post("/api/attachments/"+id.String()+"/complete", `{"preview_mime":"image/png","width":300,"height":200}`); rec.Code != 200 {
		t.Fatalf("complete: %d %s", rec.Code, rec.Body)
	}
	a := e.pub.last(id).GetAttachment()
	if a.GetPreviewMime() != "image/png" || a.GetPreviewBytes() != 0 || a.GetUploadState() != pb.UploadState_UPLOAD_STATE_READY {
		t.Fatalf("change %v", a)
	}
	rec := e.get("/api/attachments/" + id.String() + "/preview")
	if rec.Code != 200 || !bytes.Equal(rec.Body.Bytes(), original) || rec.Header().Get("Content-Type") != "image/png" {
		t.Fatalf("preview: %d %q %v", rec.Code, rec.Body, rec.Header())
	}

	// A JPEG original with a JPEG preview (the encoder's fallback): the preview object wins when it exists.
	big, prev := bytes.Repeat([]byte("j"), 5000), bytes.Repeat([]byte("q"), 300)
	id2 := e.att(image, "image/jpeg", "photo.jpg", len(big))
	e.upload(id2, big, "image/jpeg", prev)
	if rec := e.post("/api/attachments/"+id2.String()+"/complete", `{"preview_mime":"image/jpeg","width":1600,"height":1200}`); rec.Code != 200 {
		t.Fatalf("complete: %d %s", rec.Code, rec.Body)
	}
	if a := e.pub.last(id2).GetAttachment(); a.GetPreviewBytes() != 300 {
		t.Fatalf("change %v, want the preview's 300 bytes", a)
	}
	if rec := e.get("/api/attachments/" + id2.String() + "/preview"); !bytes.Equal(rec.Body.Bytes(), prev) {
		t.Fatalf("preview streamed %d bytes, want the preview", rec.Body.Len())
	}

	// A preview mime other than the original's with no preview object: not uploaded.
	id3 := e.att(image, "image/png", "c.png", 10)
	e.upload(id3, bytes.Repeat([]byte("c"), 10), "", nil)
	wantError(t, e.post("/api/attachments/"+id3.String()+"/complete", `{"preview_mime":"image/webp","width":1,"height":1}`), 409, "not_uploaded")
}

// A HEAD that fails for another reason than a missing object is 503 unavailable, logged.
func TestCompleteStoreDown(t *testing.T) {
	t.Parallel()
	e := newEnv(t, &blob.Config{Endpoint: "http://127.0.0.1:1", Region: "us-east-1", Bucket: "b", AccessKeyID: "k", SecretAccessKey: "s"}, false)
	id := e.att(image, "image/png", "shot.png", 10)
	wantError(t, e.post("/api/attachments/"+id.String()+"/complete", `{"preview_mime":"","width":0,"height":0}`), 503, "unavailable")
	if !strings.Contains(e.logs.String(), "level=ERROR") {
		t.Fatalf("the failure is not logged: %s", e.logs)
	}
}

// A15: the preview's exact headers; 404 no-store while pending or without a preview.
func TestPreview(t *testing.T) {
	t.Parallel()
	e := newEnv(t, nil, false)
	original, preview := bytes.Repeat([]byte("o"), 1000), []byte("RIFF....WEBPpreview")
	id := e.att(image, "image/png", "shot.png", len(original))
	path := "/api/attachments/" + id.String() + "/preview"
	wantError(t, e.get(path), 404, "not_found") // pending
	e.upload(id, original, "image/webp", preview)
	wantError(t, e.get(path), 404, "not_found") // uploaded, not completed
	if rec := e.post("/api/attachments/"+id.String()+"/complete", `{"preview_mime":"image/webp","width":10,"height":10}`); rec.Code != 200 {
		t.Fatalf("complete: %d %s", rec.Code, rec.Body)
	}
	rec := e.get(path)
	if rec.Code != 200 || !bytes.Equal(rec.Body.Bytes(), preview) {
		t.Fatalf("preview: %d %q", rec.Code, rec.Body)
	}
	want := map[string]string{
		"Content-Type":            "image/webp",
		"Content-Length":          strconv.Itoa(len(preview)),
		"Cache-Control":           "private, max-age=31536000, immutable",
		"X-Content-Type-Options":  "nosniff",
		"Content-Security-Policy": "default-src 'none'; sandbox",
		"Content-Disposition":     "inline",
	}
	for k, v := range want {
		if got := rec.Header().Values(k); len(got) != 1 || got[0] != v {
			t.Errorf("%s = %v, want %q", k, got, v)
		}
	}
	if len(rec.Header()) != len(want) {
		t.Errorf("headers %v, want exactly %v", rec.Header(), want)
	}

	// A file (no preview), even ready: 404.
	file := e.att(pb.AttachmentKind_ATTACHMENT_KIND_FILE, "application/pdf", "a.pdf", 10)
	e.upload(file, bytes.Repeat([]byte("x"), 10), "", nil)
	if rec := e.post("/api/attachments/"+file.String()+"/complete", `{"preview_mime":"","width":0,"height":0}`); rec.Code != 200 {
		t.Fatalf("complete: %d %s", rec.Code, rec.Body)
	}
	wantError(t, e.get("/api/attachments/"+file.String()+"/preview"), 404, "not_found")
}

// A16: a 302 to a 5-minute presigned GET with the row's type and the disposition; no-store.
func TestOriginal(t *testing.T) {
	t.Parallel()
	e := newEnv(t, nil, false)
	pdf := []byte("%PDF-1.7 tiny")
	name := `résumé "final" [1](x).pdf`
	id := e.att(pb.AttachmentKind_ATTACHMENT_KIND_FILE, "application/pdf", name, len(pdf))
	path := "/api/attachments/" + id.String() + "/original"
	wantError(t, e.get(path), 404, "not_found") // pending
	e.upload(id, pdf, "", nil)
	if rec := e.post("/api/attachments/"+id.String()+"/complete", `{"preview_mime":"","width":0,"height":0}`); rec.Code != 200 {
		t.Fatalf("complete: %d %s", rec.Code, rec.Body)
	}
	follow := func(path, wantDisp string) {
		t.Helper()
		rec := e.get(path)
		if rec.Code != 302 || rec.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("%s: %d %v", path, rec.Code, rec.Header())
		}
		loc, err := url.Parse(rec.Header().Get("Location"))
		if err != nil {
			t.Fatal(err)
		}
		qv := loc.Query()
		if qv.Get("response-content-disposition") != wantDisp || qv.Get("response-content-type") != "application/pdf" || qv.Get("X-Amz-Expires") != "300" {
			t.Fatalf("Location query %v", qv)
		}
		req, _ := http.NewRequestWithContext(e.ctx, "GET", loc.String(), nil)
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		got, _ := io.ReadAll(resp.Body)
		_ = resp.Body.Close()
		if resp.StatusCode != 200 || !bytes.Equal(got, pdf) || resp.Header.Get("Content-Disposition") != wantDisp {
			t.Fatalf("GET Location: %d %q %v", resp.StatusCode, got, resp.Header)
		}
	}
	follow(path, `inline; filename="r_sum_ _final_ [1](x).pdf"; filename*=UTF-8''r%C3%A9sum%C3%A9%20%22final%22%20%5B1%5D%28x%29.pdf`)
	follow(path+"?download=1", `attachment; filename="r_sum_ _final_ [1](x).pdf"; filename*=UTF-8''r%C3%A9sum%C3%A9%20%22final%22%20%5B1%5D%28x%29.pdf`)
}

// Every route answers 404 for another user's attachment (never 403), and a write from another origin 403.
func TestIsolationAndOrigin(t *testing.T) {
	t.Parallel()
	e := newEnv(t, nil, false)
	original, preview := bytes.Repeat([]byte("o"), 100), bytes.Repeat([]byte("p"), 10)
	id := e.att(image, "image/png", "shot.png", len(original))
	e.upload(id, original, "image/webp", preview)
	if rec := e.post("/api/attachments/"+id.String()+"/complete", `{"preview_mime":"image/webp","width":10,"height":10}`); rec.Code != 200 {
		t.Fatalf("complete: %d %s", rec.Code, rec.Body)
	}
	_, otherWS, _, other := e.newUser()
	base := "/api/attachments/" + id.String()
	for _, c := range []struct{ m, p, body string }{
		{"POST", base + "/presign", `{"preview":null}`}, {"POST", base + "/complete", `{"preview_mime":"","width":0,"height":0}`},
		{"GET", base + "/preview", ""}, {"GET", base + "/original", ""}, {"GET", base + "/original?download=1", ""},
	} {
		wantError(t, e.do(c.m, c.p, c.body, origin, other), 404, "not_found")
	}
	// The other user's presign named their own workspace, never the owner's.
	if got := e.outbox(e.prefix(id)); len(got) != 0 {
		t.Fatalf("the owner's prefix was queued: %v", got)
	}
	if got := e.outbox("ws/" + otherWS.String() + "/" + id.String() + "/"); len(got) != 1 {
		t.Fatalf("the other user's prefix: %v", got)
	}
	for _, org := range []string{"https://evil.example", ""} {
		wantError(t, e.do("POST", base+"/presign", `{"preview":null}`, org, e.tok), 403, "forbidden_origin")
		wantError(t, e.do("POST", base+"/complete", `{}`, org, e.tok), 403, "forbidden_origin")
	}
	// A bearer (a native client, ADR 0044) passes the Origin guard: the answers are the cookie's
	// with our Origin.
	for _, c := range []struct{ p, body string }{{base + "/presign", `{"preview":null}`}, {base + "/complete", `{}`}} {
		withOrigin := e.do("POST", c.p, c.body, origin, e.tok)
		req := httptest.NewRequestWithContext(e.ctx, "POST", c.p, strings.NewReader(c.body))
		req.Header.Set("Authorization", "Bearer "+e.tok)
		bearer := httptest.NewRecorder()
		e.h.ServeHTTP(bearer, req)
		if bearer.Code == 403 || bearer.Code != withOrigin.Code {
			t.Fatalf("%s with a bearer: %d %s, with the cookie and Origin: %d %s", c.p, bearer.Code, bearer.Body, withOrigin.Code, withOrigin.Body)
		}
		// A bad bearer is a 401, never a 403.
		req = httptest.NewRequestWithContext(e.ctx, "POST", c.p, strings.NewReader(c.body))
		req.Header.Set("Authorization", "Bearer "+strings.Repeat("a", 43))
		bad := httptest.NewRecorder()
		e.h.ServeHTTP(bad, req)
		wantError(t, bad, 401, "unauthenticated")
	}
	for _, c := range []struct{ m, p string }{{"POST", base + "/presign"}, {"POST", base + "/complete"}, {"GET", base + "/preview"}, {"GET", base + "/original"}, {"GET", "/api/attachments/usage"}} {
		wantError(t, e.do(c.m, c.p, "{}", origin, ""), 401, "unauthenticated")
	}
}

// A36: presign 1 000 per hour with bursts of at most 200 (refilled over a minute), per user.
func TestRateLimit(t *testing.T) {
	t.Parallel()
	e := newEnv(t, nil, false)
	missing := "/api/attachments/" + uuid.Must(uuid.NewV7()).String() + "/presign"
	call := func() *httptest.ResponseRecorder { return e.post(missing, `{"preview":null}`) }
	for i := 0; i < 200; i++ {
		if rec := call(); rec.Code != 404 {
			t.Fatalf("call %d: %d %s", i, rec.Code, rec.Body)
		}
	}
	rec := call()
	wantError(t, rec, 429, "rate_limited")
	if rec.Header().Get("Retry-After") != "1" {
		t.Fatalf("burst Retry-After = %q", rec.Header().Get("Retry-After"))
	}
	// Four more bursts 62 s apart (the burst bucket is full again each time; 62 s keeps float rounding
	// away from the edges): 1 000 calls in all, while the hour's budget refills 1 000 / 3 600 s.
	step := 62 * time.Second
	for m := 1; m <= 4; m++ {
		e.clk.advance(step)
		for i := 0; i < 200; i++ {
			if rec := call(); rec.Code != 404 {
				t.Fatalf("burst %d call %d: %d %s", m, i, rec.Code, rec.Body)
			}
		}
	}
	// The sixth burst: the hour's bucket holds 5 × 62 s of refill (86.1 tokens), so the 1 087th call of the
	// hour is refused by the hourly budget, not the burst (Retry-After rounds 3.2 s up to 4, not 1).
	e.clk.advance(step)
	for i := 0; i < 86; i++ {
		if rec := call(); rec.Code != 404 {
			t.Fatalf("burst 5 call %d: %d", i, rec.Code)
		}
	}
	rec = call()
	wantError(t, rec, 429, "rate_limited")
	if rec.Header().Get("Retry-After") != "4" {
		t.Fatalf("hourly Retry-After = %q", rec.Header().Get("Retry-After"))
	}
	// Another user has their own buckets; complete has its own too.
	_, _, _, other := e.newUser()
	if rec := e.do("POST", missing, `{"preview":null}`, origin, other); rec.Code != 404 {
		t.Fatalf("other user: %d", rec.Code)
	}
	if rec := e.post(strings.Replace(missing, "presign", "complete", 1), `{}`); rec.Code != 404 {
		t.Fatalf("complete: %d", rec.Code)
	}
}

// A38: usage is the A6 sum (referenced, or never referenced and fresh; size plus preview) and the quota.
func TestUsage(t *testing.T) {
	t.Parallel()
	e := newEnv(t, nil, false)
	usage := func() (used, quota int64) {
		t.Helper()
		rec := e.get("/api/attachments/usage")
		if rec.Code != 200 || rec.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("usage: %d %s", rec.Code, rec.Body)
		}
		var b map[string]int64
		if err := json.Unmarshal(rec.Body.Bytes(), &b); err != nil || len(b) != 2 {
			t.Fatalf("usage body %s: %v", rec.Body, err)
		}
		return b["used"], b["quota"]
	}
	if used, quota := usage(); used != 0 || quota != 1<<30 {
		t.Fatalf("empty: %d %d", used, quota)
	}
	e.att(pb.AttachmentKind_ATTACHMENT_KIND_FILE, "application/pdf", "a.pdf", 100) // never referenced
	pic := e.att(image, "image/png", "p.png", 1000)
	e.upload(pic, bytes.Repeat([]byte("o"), 1000), "image/webp", bytes.Repeat([]byte("p"), 50))
	if rec := e.post("/api/attachments/"+pic.String()+"/complete", `{"preview_mime":"image/webp","width":10,"height":10}`); rec.Code != 200 {
		t.Fatalf("complete: %d %s", rec.Code, rec.Body)
	}
	if used, _ := usage(); used != 100+1000+50 {
		t.Fatalf("two fresh: used %d", used)
	}
	// Referencing the picture keeps it counted after the fresh window; the never-referenced file drops out.
	e.apply(e.user, e.ws, &pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_TASK, Id: e.task.String(), Op: pb.Op_OP_UPDATE,
		Mask: &fieldmaskpb.FieldMask{Paths: []string{"description_md"}}, Patch: &pb.Mutation_Task{Task: &pb.Task{DescriptionMd: "![p.png](att:" + pic.String() + ")"}}})
	e.clk.advance(25 * time.Hour)
	if used, _ := usage(); used != 1050 {
		t.Fatalf("after a day: used %d, want the referenced picture's 1 050", used)
	}
	if _, err := e.pool.Exec(e.ctx, `UPDATE app_user SET storage_quota_bytes = 10737418240 WHERE id = $1`, e.user); err != nil {
		t.Fatal(err)
	}
	if _, quota := usage(); quota != 10737418240 {
		t.Fatalf("quota override: %d", quota)
	}
}

// A35: without a store every route answers 503 attachments_off (after the session check).
func TestAttachmentsOff(t *testing.T) {
	t.Parallel()
	e := newEnv(t, nil, true)
	id := uuid.Must(uuid.NewV7()).String()
	for _, c := range []struct{ m, p string }{
		{"POST", "/api/attachments/" + id + "/presign"}, {"POST", "/api/attachments/" + id + "/complete"},
		{"GET", "/api/attachments/" + id + "/preview"}, {"GET", "/api/attachments/" + id + "/original"}, {"GET", "/api/attachments/usage"},
	} {
		wantError(t, e.do(c.m, c.p, "{}", origin, e.tok), 503, "attachments_off")
	}
}

// setAccessUntil writes the signed-in workspace's entitlement row as the billing block would: a trial ending at until,
// or (nil) a lifetime.
func (e *env) setAccessUntil(until *time.Time) {
	e.t.Helper()
	plan := "lifetime"
	if until != nil {
		plan = "trial"
	}
	if _, err := e.pool.Exec(e.ctx, `INSERT INTO entitlement (id, workspace_id, user_id, plan, access_until) VALUES ($1, $2, $1, $3, $4)
		ON CONFLICT (id) DO UPDATE SET plan = EXCLUDED.plan, access_until = EXCLUDED.access_until`, e.user, e.ws, plan, until); err != nil {
		e.t.Fatal(err)
	}
}

// Without access (billing spec §5.3) an upload's presign answers 402 payment_required (an attachment made before the
// trial ended cannot start uploading); reads such as the usage stay open; the payment brings the presign back.
func TestPresignNoAccess402(t *testing.T) {
	t.Parallel()
	e := newEnv(t, nil, false)
	id := e.att(pb.AttachmentKind_ATTACHMENT_KIND_FILE, "application/pdf", "a.pdf", 10)
	ended := e.clk.now() // access ends at access_until itself
	e.setAccessUntil(&ended)
	wantError(t, e.post("/api/attachments/"+id.String()+"/presign", `{}`), 402, "payment_required")
	if rec := e.get("/api/attachments/usage"); rec.Code != 200 {
		t.Fatalf("usage without access: %d %s", rec.Code, rec.Body)
	}

	e.setAccessUntil(nil)
	if p := e.presign(id, `{}`); p.Original == nil {
		t.Fatalf("presign after payment = %+v", p)
	}
}
