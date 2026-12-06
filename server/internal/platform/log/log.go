// Package log builds the process-wide slog logger.
package log

import (
	"io"
	"log/slog"
)

// New returns a JSON logger when env is "prod" and a text logger otherwise.
func New(w io.Writer, level slog.Level, env string) *slog.Logger {
	opts := &slog.HandlerOptions{Level: level}
	if env == "prod" {
		return slog.New(slog.NewJSONHandler(w, opts))
	}
	return slog.New(slog.NewTextHandler(w, opts))
}
