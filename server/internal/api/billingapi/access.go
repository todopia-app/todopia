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
	ent, err := qs.GetEntitlementByWorkspace(ctx, pgtype.UUID{Bytes: ws, Valid: true})
	found := err == nil
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return false, fmt.Errorf("billingapi: entitlement: %w", err)
	}
	return engine.HasAccess(ent, found, now), nil
}

// PaymentRequired answers 402 {"error":"payment_required"}, never stored.
func PaymentRequired(w http.ResponseWriter) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusPaymentRequired)
	_, _ = w.Write([]byte(`{"error":"payment_required"}` + "\n"))
}
