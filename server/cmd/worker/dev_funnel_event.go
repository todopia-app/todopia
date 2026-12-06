package main

import (
	"context"
	"flag"
	"fmt"
	"io"
	"log/slog"
	"net/url"
	"time"

	"github.com/google/uuid"

	"todopia/server/internal/growth/funnel"
	"todopia/server/internal/platform/config"
	"todopia/server/internal/platform/db"
	"todopia/server/internal/platform/db/q"
	"todopia/server/internal/platform/umami"
)

// runDevFunnelEvent sends one billing goal (checkout, paid or refund) of a dev user to the
// configured Umami through growth/funnel, exactly as billing's webhook will (funnel analytics spec
// §5.5, §5.8): the scripted funnel walk uses it until billing lands. Refused when TP_ENV=prod.
func runDevFunnelEvent(ctx context.Context, cfg config.Config, args []string, stdout, stderr io.Writer) int {
	if cfg.Env == "prod" {
		_, _ = fmt.Fprintln(stderr, "dev-funnel-event is disabled when TP_ENV=prod")
		return 1
	}
	fs := flag.NewFlagSet("dev-funnel-event", flag.ContinueOnError)
	fs.SetOutput(stderr)
	email := fs.String("email", "", "the dev user's email")
	goal := fs.String("goal", "", "checkout, paid or refund")
	product := fs.String("product", "lifetime", "lifetime, pro-yearly or pro-monthly")
	amount := fs.Int64("amount", 4900, "gross amount in minor units")
	currency := fs.String("currency", "USD", "ISO 4217 code")
	if err := fs.Parse(args); err != nil {
		return 2
	}
	if *email == "" || (*goal != funnel.GoalCheckout && *goal != funnel.GoalPaid && *goal != funnel.GoalRefund) {
		_, _ = fmt.Fprintln(stderr, "dev-funnel-event: --email and --goal checkout|paid|refund are required")
		return 2
	}
	if !cfg.Umami.On() {
		_, _ = fmt.Fprintln(stderr, "dev-funnel-event: TP_UMAMI_URL and TP_UMAMI_WEBSITE_ID are not set")
		return 1
	}
	pool, err := db.Open(ctx, cfg.DatabaseURL)
	if err != nil {
		_, _ = fmt.Fprintln(stderr, err)
		return 1
	}
	defer pool.Close()
	u, err := q.New(pool).GetUserByEmail(ctx, *email)
	if err != nil {
		_, _ = fmt.Fprintf(stderr, "dev-funnel-event: no user %s: %v\n", *email, err)
		return 1
	}
	log := slog.New(slog.NewTextHandler(stderr, nil))
	s := umami.New(umami.Config{URL: cfg.Umami.URL, WebsiteID: cfg.Umami.WebsiteID, Hostname: originHost(cfg.PublicOrigin)}, log)
	rec := funnel.New(pool, s, log, time.Now)
	id := uuid.UUID(u.ID.Bytes)
	switch *goal {
	case funnel.GoalCheckout:
		_ = rec.Checkout(ctx, id, *product)
	case funnel.GoalPaid:
		_ = rec.Paid(ctx, id, *amount, *currency, *product)
	case funnel.GoalRefund:
		_ = rec.Refunded(ctx, id, *amount, *currency, *product)
	}
	s.Close(5 * time.Second)
	_, _ = fmt.Fprintf(stdout, "sent %s for %s\n", *goal, *email)
	return 0
}

// originHost is the host name of the public origin (Umami's hostname of every event), empty when it does not parse.
func originHost(origin string) string {
	if o, err := url.Parse(origin); err == nil {
		return o.Hostname()
	}
	return ""
}
