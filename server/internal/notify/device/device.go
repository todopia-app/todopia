package device

import (
	"context"
	"crypto/ecdh"
	"encoding/base64"
	"errors"
	"fmt"
	"net/url"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"todopia/server/internal/platform/db/q"
)

const (
	// MaxSubscriptions is how many browsers one user keeps; the least recently seen goes (A16).
	MaxSubscriptions = 20
	maxEndpoint      = 1024
	maxUserAgent     = 256
	kindWebPush      = "webpush"
)

// ErrNoSession means the session the subscription is bound to no longer exists (revoked while the
// request ran).
var ErrNoSession = errors.New("device: session gone")

// ErrBadSubscription means the endpoint is not allow-listed or the keys are malformed (A17).
var ErrBadSubscription = errors.New("device: bad subscription")

// Input is a browser's PushSubscription as the client sends it; the keys are base64url, padding
// tolerated.
type Input struct{ Endpoint, P256dh, Auth, UserAgent string }

// Subscription is one browser that notifies a user.
type Subscription struct {
	ID, UserID   uuid.UUID
	Kind         string // "webpush"; later "apns", "fcm"
	Endpoint     string
	P256dh, Auth []byte
}

// ValidEndpoint reports whether raw is a push service endpoint the server may POST to (A17): https,
// the default port, no userinfo, at most 1 024 bytes, and a host that is one of the known push
// services. Without this list a client could aim the server at its own network.
func ValidEndpoint(raw string) bool {
	if raw == "" || len(raw) > maxEndpoint {
		return false
	}
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.User != nil || (u.Port() != "" && u.Port() != "443") {
		return false
	}
	host := strings.ToLower(u.Hostname())
	switch host {
	case "fcm.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com":
		return true
	}
	label, ok := strings.CutSuffix(host, ".notify.windows.com")
	return ok && asciiLabels(label)
}

// asciiLabels reports whether s is one or more dot-separated labels of [a-z0-9-]: no non-ASCII
// character (IDNA would map an ideographic full stop into a different host) and no empty label.
func asciiLabels(s string) bool {
	if s == "" {
		return false
	}
	for _, l := range strings.Split(s, ".") {
		if l == "" {
			return false
		}
		for i := 0; i < len(l); i++ {
			c := l[i]
			if (c < 'a' || c > 'z') && (c < '0' || c > '9') && c != '-' {
				return false
			}
		}
	}
	return true
}

// ParseKeys decodes and checks the keys of in: p256dh a 65-byte point on the P-256 curve (an
// off-curve key would fail every send without ever being deleted), auth a 16-byte secret.
func ParseKeys(in Input) (p256dh, auth []byte, err error) {
	p256dh, err = decodeKey(in.P256dh)
	if err != nil || len(p256dh) != 65 {
		return nil, nil, ErrBadSubscription
	}
	if _, err = ecdh.P256().NewPublicKey(p256dh); err != nil {
		return nil, nil, ErrBadSubscription
	}
	auth, err = decodeKey(in.Auth)
	if err != nil || len(auth) != 16 {
		return nil, nil, ErrBadSubscription
	}
	return p256dh, auth, nil
}

func decodeKey(s string) ([]byte, error) {
	return base64.RawURLEncoding.DecodeString(strings.TrimRight(s, "="))
}

// CutUserAgent drops NUL characters (Postgres text refuses them) and cuts s at 256 bytes on a rune
// boundary.
func CutUserAgent(s string) string {
	s = strings.ReplaceAll(s, "\x00", "")
	if len(s) <= maxUserAgent {
		return s
	}
	n := maxUserAgent
	for n > 0 && !utf8.RuneStart(s[n]) {
		n--
	}
	return s[:n]
}

// Store persists subscriptions.
type Store struct {
	pool *pgxpool.Pool
	q    *q.Queries
	now  func() time.Time
}

// NewStore returns a Store; now stamps created_at / last_seen_at.
func NewStore(pool *pgxpool.Pool, now func() time.Time) *Store {
	return &Store{pool: pool, q: q.New(pool), now: now}
}

func pgUUID(u uuid.UUID) pgtype.UUID { return pgtype.UUID{Bytes: u, Valid: true} }

// Register validates in (A17) and upserts it by endpoint (A18), bound to the session whose token
// hash is sessionHash (A15): the same endpoint registered again, also by another user, updates the
// one row. Rows beyond 20 per user are evicted, the least recently seen first. ErrBadSubscription
// for an invalid input.
func (s *Store) Register(ctx context.Context, user uuid.UUID, sessionHash []byte, in Input) error {
	if !ValidEndpoint(in.Endpoint) {
		return ErrBadSubscription
	}
	p256dh, auth, err := ParseKeys(in)
	if err != nil {
		return err
	}
	id, err := uuid.NewV7()
	if err != nil {
		return fmt.Errorf("device: id: %w", err)
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("device: begin: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	qs := s.q.WithTx(tx)
	if err := qs.UpsertPushSubscription(ctx, q.UpsertPushSubscriptionParams{
		ID: pgUUID(id), UserID: pgUUID(user), SessionHash: sessionHash, Kind: kindWebPush,
		Endpoint: in.Endpoint, P256dh: p256dh, Auth: auth, UserAgent: CutUserAgent(in.UserAgent),
		CreatedAt: pgtype.Timestamptz{Time: s.now(), Valid: true},
	}); err != nil {
		if pe, ok := errors.AsType[*pgconn.PgError](err); ok && pe.Code == "23503" {
			return ErrNoSession
		}
		return fmt.Errorf("device: upsert: %w", err)
	}
	if err := qs.EvictPushSubscriptions(ctx, q.EvictPushSubscriptionsParams{UserID: pgUUID(user), Offset: MaxSubscriptions}); err != nil {
		return fmt.Errorf("device: evict: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("device: commit: %w", err)
	}
	return nil
}

// Revoke deletes the user's subscription with that endpoint; none is no error.
func (s *Store) Revoke(ctx context.Context, user uuid.UUID, endpoint string) error {
	if err := s.q.DeletePushSubscriptionByEndpoint(ctx, q.DeletePushSubscriptionByEndpointParams{
		UserID: pgUUID(user), Endpoint: endpoint,
	}); err != nil {
		return fmt.Errorf("device: revoke: %w", err)
	}
	return nil
}

// ForWorkspace returns the subscriptions of the workspace's members.
func (s *Store) ForWorkspace(ctx context.Context, ws uuid.UUID) ([]Subscription, error) {
	rows, err := s.q.PushSubscriptionsForWorkspace(ctx, pgUUID(ws))
	if err != nil {
		return nil, fmt.Errorf("device: for workspace: %w", err)
	}
	out := make([]Subscription, len(rows))
	for i, r := range rows {
		out[i] = Subscription{ID: r.ID.Bytes, UserID: r.UserID.Bytes, Kind: r.Kind, Endpoint: r.Endpoint, P256dh: r.P256dh, Auth: r.Auth}
	}
	return out, nil
}

// Delete removes one subscription by id (an unusable one, A19); none is no error.
func (s *Store) Delete(ctx context.Context, id uuid.UUID) error {
	if err := s.q.DeletePushSubscription(ctx, pgUUID(id)); err != nil {
		return fmt.Errorf("device: delete: %w", err)
	}
	return nil
}
