//go:build integration

package device_test

import (
	"os"
	"testing"

	"todopia/server/internal/platform/db/dbtest"
)

func TestMain(m *testing.M) { os.Exit(dbtest.Main(m)) }
