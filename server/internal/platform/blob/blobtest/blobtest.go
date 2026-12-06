//go:build integration

// Package blobtest provides the S3 integration-test harness: the SeaweedFS stand-in (one container
// per test package, started on first use) and a fresh bucket per call.
package blobtest

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"sync"
	"testing"
	"time"

	"github.com/testcontainers/testcontainers-go"
	"github.com/testcontainers/testcontainers-go/wait"

	"todopia/server/internal/platform/blob"
)

// Image is the stand-in, pinned like docker-compose.yml's s3 service.
const Image = "chrislusf/seaweedfs:4.53"

// The dev identity of deploy/seaweedfs/s3.json (fixed, non-secret values).
const (
	accessKey = "tpdev"
	secretKey = "tpdev-secret"
)

// The package's stand-in, started by the first Start that needs it and terminated by Stop.
var (
	startOnce sync.Once
	container testcontainers.Container
	shared    string
	startErr  error
)

// Start returns the config of a fresh, empty bucket (a random name). It uses TESTS3_ENDPOINT (a
// stand-in running with the dev identity, e.g. make db-up's) when set, where the test buckets stay
// behind; otherwise one SeaweedFS container on a free port, shared by the package's tests (each gets
// its own bucket) and terminated by Stop, which the package's TestMain calls after the run.
func Start(t testing.TB) blob.Config {
	t.Helper()
	ctx := context.Background()
	endpoint := os.Getenv("TESTS3_ENDPOINT")
	if endpoint == "" {
		startOnce.Do(func() { shared, startErr = startContainer() })
		if startErr != nil {
			t.Fatal(startErr)
		}
		endpoint = shared
	}
	buf := make([]byte, 6)
	if _, err := rand.Read(buf); err != nil {
		t.Fatal(err)
	}
	c := blob.Config{Endpoint: endpoint, Region: "us-east-1", Bucket: "tp-test-" + hex.EncodeToString(buf), AccessKeyID: accessKey, SecretAccessKey: secretKey}
	s, err := blob.New(ctx, c)
	if err != nil {
		t.Fatal(err)
	}
	// The S3 port answers before the filer behind it is ready: retry for a while.
	deadline := time.Now().Add(30 * time.Second)
	for {
		err = s.EnsureBucket(ctx)
		if err == nil {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("create bucket %s: %v", c.Bucket, err)
		}
		time.Sleep(200 * time.Millisecond)
	}
	return c
}

// Stop terminates the package's stand-in, if Start started one. Call it from TestMain after m.Run.
func Stop() {
	if container != nil {
		_ = testcontainers.TerminateContainer(container)
	}
}

// startContainer runs the stand-in with the dev identity and returns its endpoint.
func startContainer() (string, error) {
	ctx := context.Background()
	_, file, _, _ := runtime.Caller(0)
	identity := filepath.Join(filepath.Dir(file), "..", "..", "..", "..", "..", "deploy", "seaweedfs", "s3.json")
	c, err := testcontainers.Run(ctx, Image,
		testcontainers.WithFiles(testcontainers.ContainerFile{HostFilePath: identity, ContainerFilePath: "/etc/s3.json", FileMode: 0o644}),
		// A small volume size: with the default (30 GB) a few buckets exhaust the writable volumes ("No writable volumes").
		testcontainers.WithCmd("server", "-s3", "-s3.config=/etc/s3.json", "-dir=/data", "-master.volumeSizeLimitMB=16"),
		testcontainers.WithExposedPorts("8333/tcp"),
		testcontainers.WithWaitStrategy(wait.ForHTTP("/").WithPort("8333/tcp").
			WithStatusCodeMatcher(func(int) bool { return true }).WithStartupTimeout(60*time.Second)),
	)
	if c != nil {
		container = c
	}
	if err != nil {
		return "", fmt.Errorf("start seaweedfs container: %w", err)
	}
	return c.PortEndpoint(ctx, "8333/tcp", "http")
}
