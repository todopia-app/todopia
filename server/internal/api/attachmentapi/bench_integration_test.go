//go:build integration

package attachmentapi_test

import (
	"bytes"
	"context"
	"io"
	"slices"
	"strconv"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"

	"todopia/server/internal/platform/blob"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

// memStore is the zero-latency S3 fake of the budgets (spec §11.2): presigning is the real signer (it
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

func p50(d []time.Duration) time.Duration {
	s := slices.Clone(d)
	slices.Sort(s)
	return s[len(s)/2]
}

// Spec §11.2: presign and complete ≤ 2 ms p50, the preview's overhead ≤ 5 ms p50, against a
// zero-latency store (the routes' own work: session, lookup, signing, the engine's UPDATE, streaming).
func TestAttachmentRoutesBudget(t *testing.T) {
	store := newMemStore(t)
	e := newEnvWith(t, store, false)
	const n = 200
	ids := make([]uuid.UUID, n)
	original, preview := bytes.Repeat([]byte("o"), 4000), bytes.Repeat([]byte("p"), 150_000)
	for i := range ids {
		ids[i] = e.att(image, "image/png", "shot-"+strconv.Itoa(i)+".png", len(original))
	}

	measure := func(f func(id uuid.UUID)) time.Duration {
		d := make([]time.Duration, 0, n)
		for _, id := range ids {
			start := time.Now()
			f(id)
			d = append(d, time.Since(start))
		}
		return p50(d)
	}
	presign := measure(func(id uuid.UUID) {
		if rec := e.post("/api/attachments/"+id.String()+"/presign", `{"preview":{"mime":"image/webp","size":150000}}`); rec.Code != 200 {
			t.Fatalf("presign: %d %s", rec.Code, rec.Body)
		}
	})
	for _, id := range ids {
		o, p, _ := keys(e.ws, id)
		store.put(o, original)
		store.put(p, preview)
	}
	complete := measure(func(id uuid.UUID) {
		if rec := e.post("/api/attachments/"+id.String()+"/complete", `{"preview_mime":"image/webp","width":1600,"height":900}`); rec.Code != 200 {
			t.Fatalf("complete: %d %s", rec.Code, rec.Body)
		}
	})
	if e.pub.last(ids[n-1]).GetAttachment().GetUploadState() != pb.UploadState_UPLOAD_STATE_READY {
		t.Fatal("complete did not make the attachment ready")
	}
	previewP50 := measure(func(id uuid.UUID) {
		if rec := e.get("/api/attachments/" + id.String() + "/preview"); rec.Code != 200 || rec.Body.Len() != len(preview) {
			t.Fatalf("preview: %d %d bytes", rec.Code, rec.Body.Len())
		}
	})
	t.Logf("over %d attachments: presign p50 = %v, complete p50 = %v, preview (150 KB) p50 = %v", n, presign, complete, previewP50)
	if presign > 2*time.Millisecond {
		t.Errorf("presign p50 %v exceeds 2ms", presign)
	}
	if complete > 2*time.Millisecond {
		t.Errorf("complete p50 %v exceeds 2ms", complete)
	}
	if previewP50 > 5*time.Millisecond {
		t.Errorf("preview p50 %v exceeds 5ms", previewP50)
	}
}
