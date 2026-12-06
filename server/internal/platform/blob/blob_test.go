package blob_test

import (
	"context"
	"net/url"
	"strings"
	"testing"
	"time"

	"todopia/server/internal/platform/blob"
)

func unitConfig(public string) blob.Config {
	return blob.Config{Endpoint: "http://s3:8333", PublicEndpoint: public, Region: "us-east-1", Bucket: "todopia", AccessKeyID: "id", SecretAccessKey: "secret"}
}

// With a public endpoint, presigned URLs are made for it (path-style, the bucket in the path); without
// one they use the endpoint.
func TestPresignUsesPublicEndpoint(t *testing.T) {
	ctx := context.Background()
	for name, tc := range map[string]struct{ public, wantScheme, wantHost string }{
		"https public":   {"https://todopia.example", "https", "todopia.example"},
		"http with port": {"http://localhost:8080", "http", "localhost:8080"},
		"unset":          {"", "http", "s3:8333"},
	} {
		t.Run(name, func(t *testing.T) {
			s, err := blob.New(ctx, unitConfig(tc.public))
			if err != nil {
				t.Fatal(err)
			}
			put, err := s.PresignPut(ctx, "att/key", "image/png", 10, time.Minute)
			if err != nil {
				t.Fatal(err)
			}
			get, err := s.PresignGet(ctx, "att/key", time.Minute, "", "")
			if err != nil {
				t.Fatal(err)
			}
			for kind, raw := range map[string]string{"put": put.URL, "get": get} {
				u, err := url.Parse(raw)
				if err != nil {
					t.Fatal(err)
				}
				if u.Scheme != tc.wantScheme || u.Host != tc.wantHost {
					t.Errorf("%s: %s://%s, want %s://%s", kind, u.Scheme, u.Host, tc.wantScheme, tc.wantHost)
				}
				if u.Path != "/todopia/att/key" || !strings.Contains(raw, "X-Amz-Signature=") {
					t.Errorf("%s: not a path-style signed URL: %s", kind, raw)
				}
			}
		})
	}
}
