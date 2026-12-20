// Package connect connects and disconnects calendar accounts (spec 2026-11-27 §5.1, §5.8, §6.5; ADR 0084):
// Google through its own OAuth flow (google.go; not the sign-in's) with state and PKCE kept in
// calendar_connect, the ID token verified and the granted scopes checked; a calendar by its address
// (link.go); iCloud with an app-specific password (icloud.go). Each brings a secret that is sealed (platform/secretbox, bound to the account id) and an
// account written through the sync engine. Disconnect purges what the account brought and queues a
// Google token for revocation.
package connect

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/protobuf/types/known/fieldmaskpb"

	"todopia/server/internal/calendars/diff"
	"todopia/server/internal/calendars/icloud"
	"todopia/server/internal/calendars/link"
	"todopia/server/internal/calendars/model"
	"todopia/server/internal/planner/calendar"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/platform/secretbox"
	"todopia/server/internal/sync/engine"
)

// Result is how a connect ended, for the app's notice (the callback's fragment).
type Result string

// Results of Finish.
const (
	Connected    Result = "connected"
	Denied       Result = "denied"
	AdminBlocked Result = "admin_blocked"
	ScopeMissing Result = "scope_missing"
	Limit        Result = "limit"
	Expired      Result = "expired"
)

// MaxAccounts is how many accounts one person may sign in to (Google and iCloud together), MaxLinks how
// many calendar links they may add.
const (
	MaxAccounts = 5
	MaxLinks    = 10
)

// stateTTL is how long a connect may take (spec §6.5).
const stateTTL = 10 * time.Minute

// writeChunk is the most mutations one transaction writes (spec §6.3 step 6: the syncer's 200, measured against the
// lock's 50 ms).
const writeChunk = 200

var (
	// ErrNotFound: no such account of this person in this workspace.
	ErrNotFound = errors.New("connect: calendar account not found")
	// ErrOff: this server cannot connect that service (no OAuth client).
	ErrOff = errors.New("connect: this calendar service is off")
)

// Jobs makes an account's work due now (the calendars loop).
type Jobs interface {
	MakeDue(ctx context.Context, account uuid.UUID) error
}

// Config builds a Service. Google is off without a ClientID; its OAuth endpoints default to Google's own,
// Issuer and JWKSURL verify the ID token. Links reads calendar
// links, ICloud iCloud accounts.
type Config struct {
	Pool                   *pgxpool.Pool
	Engine                 *engine.Engine
	Box                    *secretbox.Box
	Jobs                   Jobs
	Now                    func() time.Time
	Log                    *slog.Logger
	Links                  *link.Provider
	ICloud                 *icloud.Provider
	ClientID, ClientSecret string
	// RedirectURL is {TP_PUBLIC_ORIGIN}/api/calendars/google/callback.
	RedirectURL                        string
	AuthURL, TokenURL, Issuer, JWKSURL string
}

// Service connects and disconnects accounts. Use it by pointer.
type Service struct {
	pool   *pgxpool.Pool
	engine *engine.Engine
	box    *secretbox.Box
	jobs   Jobs
	now    func() time.Time
	log    *slog.Logger
	google *googleFlow
	links  *link.Provider
	icloud *icloud.Provider
}

// New builds the service.
func New(c Config) *Service {
	log := c.Log
	if log == nil {
		log = slog.Default()
	}
	return &Service{pool: c.Pool, engine: c.Engine, box: c.Box, jobs: c.Jobs, now: c.Now, log: log, google: newGoogleFlow(c), links: c.Links, icloud: c.ICloud}
}

func pgu(u uuid.UUID) pgtype.UUID { return pgtype.UUID{Bytes: u, Valid: true} }

// grant is what a way of connecting brings: whose account it is at the service (subject), its label, the secret
// to seal. fixed is the one calendar of an account without a list of its own (a link).
type grant struct {
	provider, subject, email, name string
	secret, scopes                 string
	fixed                          *model.Calendar
}

// connected stores the grant's account and makes its first sync due.
func (s *Service) connected(ctx context.Context, user, ws uuid.UUID, g grant) (Result, error) {
	acc, res, err := s.store(ctx, user, ws, g)
	if err != nil || res != Connected {
		return res, err
	}
	if err := s.jobs.MakeDue(ctx, acc); err != nil {
		s.log.Warn("calendar connect: making the first sync due failed", "account", acc, "err", err)
	}
	return Connected, nil
}

var providers = map[string]pb.CalendarProvider{
	calendar.ProviderGoogle: pb.CalendarProvider_CALENDAR_PROVIDER_GOOGLE,
	calendar.ProviderLink:   pb.CalendarProvider_CALENDAR_PROVIDER_LINK,
	calendar.ProviderICloud: pb.CalendarProvider_CALENDAR_PROVIDER_ICLOUD,
}

// full reports whether the person has as many accounts of the provider's kind as they may.
func full(ctx context.Context, qs *q.Queries, user uuid.UUID, provider string) (bool, error) {
	count, most := qs.CountUserCalendarAccounts, MaxAccounts
	if provider == calendar.ProviderLink {
		count, most = qs.CountUserCalendarLinks, MaxLinks
	}
	n, err := count(ctx, pgu(user))
	if err != nil {
		return false, fmt.Errorf("connect: count accounts: %w", err)
	}
	return n >= int64(most), nil
}

// store creates the account (or refreshes the one of the same subject) in one transaction: the synced
// row, its sealed secret, its first jobs and a link's calendar.
func (s *Service) store(ctx context.Context, user, ws uuid.UUID, g grant) (uuid.UUID, Result, error) {
	var acc uuid.UUID
	res := Connected
	err := s.engine.ApplySystemFn(ctx, ws, func(ctx context.Context, tx *engine.SystemTx) error {
		qs := tx.Queries()
		existing, err := qs.CalendarAccountBySubject(ctx, q.CalendarAccountBySubjectParams{UserID: pgu(user),
			Provider: g.provider, Subject: g.subject})
		found := err == nil && uuid.UUID(existing.WorkspaceID.Bytes) == ws
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return fmt.Errorf("connect: find account: %w", err)
		}
		if found {
			acc = uuid.UUID(existing.AccountID.Bytes)
		} else {
			if over, err := full(ctx, qs, user, g.provider); err != nil || over {
				res = Limit
				return err
			}
			if acc, err = uuid.NewV7(); err != nil {
				return err
			}
		}
		sealed, keyID, err := s.box.Seal([]byte(g.secret), acc[:])
		if err != nil {
			return err
		}
		m := &pb.Mutation{Entity: pb.EntityKind_ENTITY_KIND_CALENDAR_ACCOUNT, Id: acc.String(),
			Patch: &pb.Mutation_CalendarAccount{CalendarAccount: &pb.CalendarAccount{UserId: user.String(),
				Provider: providers[g.provider], Email: g.email, DisplayName: g.name,
				State: pb.CalendarAccountState_CALENDAR_ACCOUNT_STATE_OK}}}
		if found {
			m.Op, m.Mask = pb.Op_OP_UPDATE, &fieldmaskpb.FieldMask{Paths: []string{"email", "state"}}
		} else {
			m.Op, m.Mask = pb.Op_OP_CREATE, &fieldmaskpb.FieldMask{Paths: []string{"user_id", "provider", "email", "display_name", "state"}}
		}
		if err := tx.Apply(ctx, []*pb.Mutation{m}); err != nil {
			return err
		}
		if found {
			err = qs.UpdateCalendarAccountToken(ctx, q.UpdateCalendarAccountTokenParams{AccountID: pgu(acc),
				RefreshToken: sealed, TokenKeyID: keyID, Scopes: g.scopes})
		} else {
			err = qs.InsertCalendarAccountSecret(ctx, q.InsertCalendarAccountSecretParams{AccountID: pgu(acc), UserID: pgu(user),
				Provider: g.provider, Subject: g.subject, RefreshToken: sealed, TokenKeyID: keyID, Scopes: g.scopes})
		}
		if err != nil {
			return fmt.Errorf("connect: store secret: %w", err)
		}
		if g.fixed != nil && !found {
			if err := s.storeFixed(ctx, tx, ws, acc, *g.fixed); err != nil {
				return err
			}
		}
		return s.due(ctx, qs, acc, "list", acc, ws)
	})
	if err != nil {
		return uuid.Nil, "", err
	}
	return acc, res, nil
}

// due makes a job of the account due now.
func (s *Service) due(ctx context.Context, qs *q.Queries, target uuid.UUID, kind string, acc, ws uuid.UUID) error {
	return qs.UpsertCalendarJob(ctx, q.UpsertCalendarJobParams{TargetID: pgu(target), Kind: kind, WorkspaceID: pgu(ws),
		AccountID: pgu(acc), DueAt: pgtype.Timestamptz{Time: s.now(), Valid: true}})
}

// Disconnect removes user's account from ws (spec §5.8): its events are purged in chunks, then its
// calendars and the account, whose token goes to the revocation outbox in the same transaction (the
// loop revokes it at Google). The push channels are left to expire: the webhook ignores channels it
// no longer knows. ErrNotFound when the account is not the user's in ws.
func (s *Service) Disconnect(ctx context.Context, ws, user, account uuid.UUID) error {
	qs := q.New(s.pool)
	a, err := qs.GetCalendarAccount(ctx, pgu(account))
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && (uuid.UUID(a.WorkspaceID.Bytes) != ws || uuid.UUID(a.UserID.Bytes) != user)) {
		return ErrNotFound
	}
	if err != nil {
		return fmt.Errorf("connect: load account: %w", err)
	}
	cals, err := qs.CalendarIDsOfAccount(ctx, pgu(account))
	if err != nil {
		return fmt.Errorf("connect: calendars: %w", err)
	}
	events, err := qs.ExternalEventIDsOfCalendars(ctx, cals)
	if err != nil {
		return fmt.Errorf("connect: events: %w", err)
	}
	purge := func(kind pb.EntityKind, ids []pgtype.UUID) []*pb.Mutation {
		out := make([]*pb.Mutation, len(ids))
		for i, id := range ids {
			out[i] = &pb.Mutation{Entity: kind, Id: uuid.UUID(id.Bytes).String(), Op: pb.Op_OP_PURGE}
		}
		return out
	}
	for _, chunk := range diff.Chunks(purge(pb.EntityKind_ENTITY_KIND_EXTERNAL_EVENT, events), writeChunk) {
		if err := s.engine.ApplySystemFn(ctx, ws, func(ctx context.Context, tx *engine.SystemTx) error {
			if err := tx.Apply(ctx, chunk); err != nil {
				return err
			}
			return redactPurged(ctx, tx.Queries(), ws, chunk)
		}); err != nil {
			return fmt.Errorf("connect: purge events: %w", err)
		}
	}
	return s.engine.ApplySystemFn(ctx, ws, func(ctx context.Context, tx *engine.SystemTx) error {
		qs := tx.Queries()
		// Under the lock: a concurrent disconnect may have removed the account meanwhile.
		if _, err := qs.GetCalendarAccount(ctx, pgu(account)); errors.Is(err, pgx.ErrNoRows) {
			return ErrNotFound
		} else if err != nil {
			return fmt.Errorf("connect: load account: %w", err)
		}
		// An account without a token (worker dev-calendar-seed) has nothing to revoke.
		sec, err := qs.GetCalendarAccountSecret(ctx, pgu(account))
		switch {
		case errors.Is(err, pgx.ErrNoRows):
		case err != nil:
			return fmt.Errorf("connect: load token: %w", err)
		case sec.Provider != calendar.ProviderGoogle: // a link or a password cannot be revoked from here
		default:
			if err := qs.EnqueueCalendarRevocation(ctx, q.EnqueueCalendarRevocationParams{AccountID: pgu(account), Provider: sec.Provider,
				RefreshToken: sec.RefreshToken, TokenKeyID: sec.TokenKeyID}); err != nil {
				return fmt.Errorf("connect: queue revocation: %w", err)
			}
		}
		if err := qs.DeleteCalendarJobsOfAccount(ctx, pgu(account)); err != nil {
			return fmt.Errorf("connect: delete jobs: %w", err)
		}
		// Read again under the workspace lock: a sync may have added a calendar or events since.
		cals, err := qs.CalendarIDsOfAccount(ctx, pgu(account))
		if err != nil {
			return fmt.Errorf("connect: calendars: %w", err)
		}
		left, err := qs.ExternalEventIDsOfCalendars(ctx, cals)
		if err != nil {
			return fmt.Errorf("connect: events: %w", err)
		}
		muts := append(purge(pb.EntityKind_ENTITY_KIND_EXTERNAL_EVENT, left), purge(pb.EntityKind_ENTITY_KIND_EXTERNAL_CALENDAR, cals)...)
		muts = append(muts, &pb.Mutation{Entity: pb.EntityKind_ENTITY_KIND_CALENDAR_ACCOUNT, Id: account.String(), Op: pb.Op_OP_PURGE})
		if err := tx.Apply(ctx, muts); err != nil {
			return err
		}
		if err := redactPurged(ctx, qs, ws, muts); err != nil {
			return err
		}
		return qs.NotifyCalendarJobs(ctx)
	})
}

// redactPurged drops the content of the purged external rows' earlier changes (spec §5.8, §8), in the purge's own
// transaction: nothing of a dropped or disconnected meeting stays in the change log.
func redactPurged(ctx context.Context, qs *q.Queries, ws uuid.UUID, muts []*pb.Mutation) error {
	if len(muts) == 0 {
		return nil
	}
	entities := make([]int16, 0, 3)
	ids := make([]pgtype.UUID, 0, len(muts))
	for _, m := range muts {
		if !slices.Contains(entities, int16(m.Entity)) {
			entities = append(entities, int16(m.Entity))
		}
		ids = append(ids, pgtype.UUID{Bytes: uuid.MustParse(m.Id), Valid: true})
	}
	if _, err := qs.RedactExternalChanges(ctx, q.RedactExternalChangesParams{WorkspaceID: pgtype.UUID{Bytes: ws, Valid: true}, Entities: entities, Ids: ids}); err != nil {
		return fmt.Errorf("redact purged changes: %w", err)
	}
	return nil
}
