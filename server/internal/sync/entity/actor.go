package entity

import (
	"context"
	"errors"
	"time"

	"github.com/google/uuid"
)

type actorKey struct{}

// WithActor returns ctx carrying the user who performs the mutations of a push.
// The engine sets it in Apply, so a codec that needs the mutating user (the
// ownership rule of user_settings) reads it with ActorFrom while the Entity
// interface stays unchanged.
func WithActor(ctx context.Context, user uuid.UUID) context.Context {
	return context.WithValue(ctx, actorKey{}, user)
}

// ActorFrom returns the user set by WithActor.
func ActorFrom(ctx context.Context) (uuid.UUID, bool) {
	u, ok := ctx.Value(actorKey{}).(uuid.UUID)
	return u, ok
}

type systemKey struct{}

// WithSystem returns ctx marking the mutations as the server's own (Engine.ApplySystem, ADR 0022):
// a codec then allows what no client may do, such as an attachment's server fields.
func WithSystem(ctx context.Context) context.Context {
	return context.WithValue(ctx, systemKey{}, true)
}

// IsSystem reports whether ctx was marked by WithSystem.
func IsSystem(ctx context.Context) bool {
	s, _ := ctx.Value(systemKey{}).(bool)
	return s
}

type collectKey struct{}

// WithCollectBefore returns ctx marking a system PURGE of an attachment as the GC's (A7): the codec
// purges the row only if it is still collectable at cutoff when read under the workspace lock
// (unreferenced since before cutoff, or pending and created before it), else refuses it as not
// found, which the GC skips (final review, T5: a row re-referenced or completed after the GC's select).
func WithCollectBefore(ctx context.Context, cutoff time.Time) context.Context {
	return context.WithValue(ctx, collectKey{}, cutoff)
}

// collectBefore returns the cutoff set by WithCollectBefore.
func collectBefore(ctx context.Context) (time.Time, bool) {
	t, ok := ctx.Value(collectKey{}).(time.Time)
	return t, ok
}

type nowKey struct{}

// WithNow returns ctx carrying the push's clock. The engine sets it for every write path (Apply,
// the trash purge, ApplySystem), so what a codec stamps outside Validate (a cascade's reference
// flips, a re-homing, the blob deletion outbox's not_before) uses the push's time, never SQL now().
func WithNow(ctx context.Context, now time.Time) context.Context {
	return context.WithValue(ctx, nowKey{}, micro(now))
}

// NowFrom is the push's clock for an OnApply hook (a hook runs inside the apply, after WithNow).
func NowFrom(ctx context.Context) (time.Time, bool) {
	t, ok := ctx.Value(nowKey{}).(time.Time)
	return t, ok
}

// pushNow returns the clock set by WithNow; its absence is a wiring bug (a plain error).
func pushNow(ctx context.Context) (time.Time, error) {
	if t, ok := ctx.Value(nowKey{}).(time.Time); ok {
		return t, nil
	}
	return time.Time{}, errors.New("entity: the push's clock is not in the context (WithNow)")
}
