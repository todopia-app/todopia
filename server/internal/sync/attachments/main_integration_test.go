//go:build integration

package attachments_test

import (
	"os"
	"testing"

	"todopia/server/internal/platform/blob/blobtest"
	"todopia/server/internal/platform/db/dbtest"
)

func TestMain(m *testing.M) {
	code := dbtest.Main(m)
	blobtest.Stop()
	os.Exit(code)
}
