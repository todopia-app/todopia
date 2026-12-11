package main

import (
	"context"
	"flag"
	"fmt"
	"io"
	"log/slog"

	"github.com/google/uuid"

	"todopia/server/internal/notify/weekly"
	"todopia/server/internal/platform/config"
	"todopia/server/internal/platform/db"
	"todopia/server/internal/platform/mail"
)

// parseWeeklyReportFlags returns weekly-report's --user; --now is required (the one mode: send now).
func parseWeeklyReportFlags(args []string) (uuid.UUID, bool) {
	fs := flag.NewFlagSet("weekly-report", flag.ContinueOnError)
	fs.SetOutput(io.Discard)
	user := fs.String("user", "", "the account's id")
	now := fs.Bool("now", false, "send now, outside the Monday window")
	if err := fs.Parse(args); err != nil || fs.NArg() != 0 || !*now {
		return uuid.Nil, false
	}
	id, err := uuid.Parse(*user)
	return id, err == nil
}

// runWeeklyReport sends one account's weekly report now (weekly.Loop.SendOne): the owner's own report first, the
// Monday after a deploy (retention-email spec, Rollout). It sends through the sender the server would use (the dev
// log sender's capture in dev) and prints the account's id, never its address.
func runWeeklyReport(ctx context.Context, cfg config.Config, args []string, stdout, stderr io.Writer) int {
	user := uuid.MustParse(args[0]) // validated by parseWeeklyReportFlags
	log := slog.New(slog.NewTextHandler(stderr, nil))
	sender, err := mail.FromConfig(cfg, log)
	if err != nil {
		_, _ = fmt.Fprintln(stderr, err)
		return 1
	}
	pool, err := db.Open(ctx, cfg.DatabaseURL)
	if err != nil {
		_, _ = fmt.Fprintln(stderr, err)
		return 1
	}
	defer pool.Close()
	if err := weekly.NewLoop(cfg, pool, sender, log).SendOne(ctx, user); err != nil {
		_, _ = fmt.Fprintln(stderr, "weekly-report:", err)
		return 1
	}
	_, _ = fmt.Fprintf(stdout, "weekly-report: sent %s's report\n", user)
	return 0
}
