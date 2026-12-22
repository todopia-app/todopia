//go:build integration

package attachmentapi_test

import (
	"bytes"
	"context"
	"io"
	"sync"
	"testing"
	"time"

	"todopia/server/internal/platform/blob"
	"todopia/server/internal/platform/db/dbtest"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

// memStore is the S3 fake of the counted routes (spec §11.2): presigning is the real signer (it
// is local work), HEAD and GET read an in-memory map.
type memStore struct {
	signer *blob.Store
	mu     sync.Mutex
	objs   map[string][]byte
}

func newMemStore(t *testing.T) *memStore {
	t.Helper()
	s, err := blob.New(context.Background(), blob.Config{Endpoint: "http://127.0.0.1:1", Region: "us-east-1", Bucket: "bench", AccessKeyID: "k", SecretAccessKey: "s"})
	if err != nil {
		t.Fatal(err)
	}
	return &memStore{signer: s, objs: map[string][]byte{}}
}

func (m *memStore) put(key string, b []byte) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.objs[key] = b
}

func (m *memStore) PresignPut(ctx context.Context, key, mime string, size int64, ttl time.Duration) (blob.Presigned, error) {
	return m.signer.PresignPut(ctx, key, mime, size, ttl)
}

func (m *memStore) PresignGet(ctx context.Context, key string, ttl time.Duration, contentType, disposition string) (string, error) {
	return m.signer.PresignGet(ctx, key, ttl, contentType, disposition)
}

func (m *memStore) Head(_ context.Context, key string) (int64, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	b, ok := m.objs[key]
	if !ok {
		return 0, blob.ErrNotFound
	}
	return int64(len(b)), nil
}

func (m *memStore) Get(_ context.Context, key string) (io.ReadCloser, int64, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	b, ok := m.objs[key]
	if !ok {
		return nil, 0, blob.ErrNotFound
	}
	return io.NopCloser(bytes.NewReader(b)), int64(len(b)), nil
}

// TestAttachmentRoutesWork: each route's statements over 2 000 attachments are the few it needs (spec §11.2; the session's
// lookup among them), against a store in memory.
func TestAttachmentRoutesWork(t *testing.T) {
	t.Parallel()
	store := newMemStore(t)
	e := newEnvWith(t, store, false)
	original, preview := bytes.Repeat([]byte("o"), 4000), bytes.Repeat([]byte("p"), 150_000)
	id := e.att(image, "image/png", "shot.png", len(original))
	if _, err := e.pool.Exec(e.ctx, `INSERT INTO attachment SELECT (jsonb_populate_record(a, jsonb_build_object('id', gen_random_uuid()))).*
		FROM attachment a, generate_series(1, 2000) WHERE a.id = $1`, id); err != nil {
		t.Fatal(err)
	}
	if _, err := e.pool.Exec(e.ctx, `ANALYZE attachment`); err != nil {
		t.Fatal(err)
	}
	o, p, _ := keys(e.ws, id)
	store.put(o, original)
	store.put(p, preview)
	route := func(name string, limit dbtest.Work, call func()) {
		t.Helper()
		w := dbtest.Measure(t, e.pool, call)
		t.Logf("%s: %+v", name, w)
		if w.Statements > limit.Statements || w.Rows > limit.Rows {
			t.Errorf("%s = %+v, at most %+v", name, w, limit)
		}
	}
	route("presign", dbtest.Work{Statements: 3, Rows: 3}, func() {
		if rec := e.post("/api/attachments/"+id.String()+"/presign", `{"preview":{"mime":"image/webp","size":150000}}`); rec.Code != 200 {
			t.Fatalf("presign: %d %s", rec.Code, rec.Body)
		}
	})
	route("complete", dbtest.Work{Statements: 10, Rows: 9}, func() {
		if rec := e.post("/api/attachments/"+id.String()+"/complete", `{"preview_mime":"image/webp","width":1600,"height":900}`); rec.Code != 200 {
			t.Fatalf("complete: %d %s", rec.Code, rec.Body)
		}
	})
	if e.pub.last(id).GetAttachment().GetUploadState() != pb.UploadState_UPLOAD_STATE_READY {
		t.Fatal("complete did not make the attachment ready")
	}
	route("preview", dbtest.Work{Statements: 2, Rows: 3}, func() {
		if rec := e.get("/api/attachments/" + id.String() + "/preview"); rec.Code != 200 || rec.Body.Len() != len(preview) {
			t.Fatalf("preview: %d %d bytes", rec.Code, rec.Body.Len())
		}
	})
}
