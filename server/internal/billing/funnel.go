package billing

import (
	"context"

	"github.com/google/uuid"
)

// FunnelRecorder records the paid steps of the funnel (billing spec, the funnel's contract): a checkout opened, a
// payment and a refund, with amounts in minor units. Errors are the recorder's own; the caller logs them and goes on
// (a funnel event never fails a payment).
type FunnelRecorder interface {
	Checkout(ctx context.Context, userID uuid.UUID, product string) error
	Paid(ctx context.Context, userID uuid.UUID, amountMinor int64, currency, product string) error
	Refunded(ctx context.Context, userID uuid.UUID, amountMinor int64, currency, product string) error
}

// NopFunnel records nothing (no funnel wired: tests, self-host).
type NopFunnel struct{}

// Checkout implements FunnelRecorder.
func (NopFunnel) Checkout(context.Context, uuid.UUID, string) error { return nil }

// Paid implements FunnelRecorder.
func (NopFunnel) Paid(context.Context, uuid.UUID, int64, string, string) error { return nil }

// Refunded implements FunnelRecorder.
func (NopFunnel) Refunded(context.Context, uuid.UUID, int64, string, string) error { return nil }
