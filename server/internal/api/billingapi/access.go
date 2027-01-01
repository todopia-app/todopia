// Package billingapi is the HTTP surface of billing (spec docs/specs/2026-12-04-billing-design.md, ADR 0064). This
// file is the write gate the other API packages share (spec §5.3, "Writes through HTTP"): an account without access
// may read everything, and its writes through HTTP (an import and its undo, an attachment upload's presign, a
// calendar connect) answer 402 payment_required. billingapi.go holds the billing routes themselves: the public offer,
// Paddle's webhook, the checkout, the portal and the switch.
package billingapi

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"todopia/server/internal/platform/db/q"
	"todopia/server/internal/sync/engine"
)

// Writable reports whether workspace ws may change data at now, by engine.HasAccess on its entitlement row (no row,
// an access_until of NULL or one after now is access; access ends at access_until itself), as the sync engine's
// push gate decides.
func Writable(ctx context.Context, qs *q.Queries, ws uuid.UUID, now time.Time) (bool, error) {
	ent, found, err := entitlement(ctx, qs, ws)
	if err != nil {
		return false, err
	}
	return engine.HasAccess(ent, found, now), nil
}

// entitlement is the workspace's entitlement row, if it has one.
func entitlement(ctx context.Context, qs *q.Queries, ws uuid.UUID) (q.Entitlement, bool, error) {
	ent, err := qs.GetEntitlementByWorkspace(ctx, pgtype.UUID{Bytes: ws, Valid: true})
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return q.Entitlement{}, false, fmt.Errorf("billingapi: entitlement: %w", err)
	}
	return ent, err == nil, nil
}

// PaymentRequired answers 402 {"error":"payment_required"}, never stored.
func PaymentRequired(w http.ResponseWriter) { refuse(w, "payment_required") }

func refuse(w http.ResponseWriter, code string) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusPaymentRequired)
	_, _ = w.Write([]byte(`{"error":"` + code + `"}` + "\n"))
}

// AtChill reports whether the workspace has access at the Chill level only (ADR 0110): engine.HasAccess without
// engine.HasFull.
func AtChill(ctx context.Context, qs *q.Queries, ws uuid.UUID, now time.Time) (bool, error) {
	ent, found, err := entitlement(ctx, qs, ws)
	return err == nil && engine.HasAccess(ent, found, now) && !engine.HasFull(ent, found, now), err
}

// Full answers whether the workspace has the full version (engine.HasFull, ADR 0110), for what only it has: external
// calendars, AI assistants and imports. Not full writes the refusal: 402 payment_required without access at all, 402
// full_version at the Chill level. A failing read is returned, nothing written.
func Full(ctx context.Context, w http.ResponseWriter, qs *q.Queries, ws uuid.UUID, now time.Time) (bool, error) {
	ent, found, err := entitlement(ctx, qs, ws)
	switch {
	case err != nil:
		return false, err
	case engine.HasFull(ent, found, now):
		return true, nil
	case engine.HasAccess(ent, found, now):
		refuse(w, "full_version")
	default:
		PaymentRequired(w)
	}
	return false, nil
}
