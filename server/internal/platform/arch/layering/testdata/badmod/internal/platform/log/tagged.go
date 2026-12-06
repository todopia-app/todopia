//go:build integration

// Package log imports upward only under the integration build tag.
package log

import _ "todopia/server/internal/api/router"
