// Package syncer is the calendars block's runner of one account or one calendar (spec 2026-11-27
// §6.3): it refreshes the access token, fetches the calendar list or a calendar's events from the
// provider, keeps the source events, expands them into the window and writes the differences
// through the sync engine in chunks. The daily roll re-expands without a fetch. The job loop
// (loop.go) decides when each runs.
package syncer

import (
	"bytes"
	"context"
	"encoding/json"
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
	"google.golang.org/protobuf/types/known/timestamppb"

	"todopia/server/internal/calendars/diff"
	"todopia/server/internal/calendars/expand"
	"todopia/server/internal/calendars/model"
	"todopia/server/internal/calendars/provider"
	"todopia/server/internal/planner"
	"todopia/server/internal/planner/calendar"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/platform/secretbox"
	"todopia/server/internal/sync/engine"
	"todopia/server/internal/sync/entity"
)

var (
	// ErrGone: the account or the calendar no longer exists (disconnected meanwhile); stop.
	ErrGone = errors.New("syncer: gone")
	// ErrReconnect: the provider refused the grant; the account is marked reconnect.
	ErrReconnect = errors.New("syncer: reconnect needed")
)

const (
	defaultMaxOccurrences = 10_000
	// expandWithin bounds one calendar's expansion (30 dense series take milliseconds): past it, it is too large.
	expandWithin = 15 * time.Second
	// defaultChunk keeps one transaction's hold of the workspace lock near the spec's 50 ms (§6.3 step 6): about
	// 100–120 ms for 500 mutations on a dev Mac (final review), so 200.
	defaultChunk = 200
	// syncedEvery is how stale an account's last_synced_at may get before an events fetch writes it: the device
	// return's staleness (StaleAfter), so a Hello after it fetches and marks once, and every mark is a synced change
	// pushed to every device (dozens a day at 5 minutes).
	syncedEvery = StaleAfter
)

// accesses are the access values a read may report (provider.EventsPage.Access).
var accesses = map[string]pb.CalendarAccess{calendar.AccessReader: pb.CalendarAccess_CALENDAR_ACCESS_READER,
	calendar.AccessFreeBusy: pb.CalendarAccess_CALENDAR_ACCESS_FREE_BUSY}

// Syncer runs the fetches. Use it by pointer; Pool, Engine, Box, Providers and Now are required.
type Syncer struct {
	Pool   *pgxpool.Pool
	Engine *engine.Engine
	Box    *secretbox.Box
	// Providers are the calendar services this server has, by a calendar account's provider value.
	Providers map[string]provider.Provider
	Now       func() time.Time
	Log       *slog.Logger
	// MaxOccurrences caps a calendar in the window (0: 10 000); ChunkSize caps a transaction (0: 500).
	MaxOccurrences, ChunkSize int
}

func pgu(u uuid.UUID) pgtype.UUID { return pgtype.UUID{Bytes: u, Valid: true} }

func (s *Syncer) log() *slog.Logger {
	if s.Log != nil {
		return s.Log
	}
	return slog.Default()
}

func (s *Syncer) chunk() int {
	if s.ChunkSize > 0 {
		return s.ChunkSize
	}
	return defaultChunk
}

func (s *Syncer) maxOccurrences() int {
	if s.MaxOccurrences > 0 {
		return s.MaxOccurrences
	}
	return defaultMaxOccurrences
}

// gone maps a write refused because a row vanished meanwhile to ErrGone.
func gone(err error) error {
	var pe *planner.Error
	if errors.As(err, &pe) && pe.Code == planner.CodeNotFound {
		return ErrGone
	}
	return err
}

// goneUnlessThere is gone(err), except that a NOT_FOUND while calendar cal still exists is a retryable conflict: a
// row another job purged meanwhile (the account's roll and a fetch of one calendar overlap after midnight; both
// diff stored rows read outside the workspace lock). Ending the job there would freeze the calendar for good.
func (s *Syncer) goneUnlessThere(ctx context.Context, cal pgtype.UUID, err error) error {
	if g := gone(err); !errors.Is(g, ErrGone) {
		return g
	}
	if _, gerr := q.New(s.Pool).GetExternalCalendar(ctx, cal); errors.Is(gerr, pgx.ErrNoRows) {
		return ErrGone
	} else if gerr != nil {
		return fmt.Errorf("syncer: calendar after a refused write: %w", gerr)
	}
	return fmt.Errorf("syncer: calendar %s changed meanwhile, retry: %w", uuid.UUID(cal.Bytes), err)
}

// opened is a session with the sealed secret it was opened with: what the provider says of the secret counts only while it
// is still the account's (a link replaced or a password renewed meanwhile).
type opened struct {
	provider.Session
	sealed []byte
}

// open is a session of the account at its provider, with its secret unsealed. A provider this server is not
// configured for is ErrUnavailable: the account's data stays until it comes back or is disconnected.
func (s *Syncer) open(ctx context.Context, acc q.CalendarAccount) (opened, error) {
	id := uuid.UUID(acc.ID.Bytes)
	p, ok := s.Providers[acc.Provider]
	if !ok {
		return opened{}, fmt.Errorf("%w: %s is not configured", provider.ErrUnavailable, acc.Provider)
	}
	sec, err := q.New(s.Pool).GetCalendarAccountSecret(ctx, acc.ID)
	if errors.Is(err, pgx.ErrNoRows) {
		return opened{}, ErrGone
	}
	if err != nil {
		return opened{}, fmt.Errorf("syncer: load token: %w", err)
	}
	secret, err := s.Box.Open(sec.RefreshToken, sec.TokenKeyID, id[:])
	if err != nil {
		return opened{}, fmt.Errorf("syncer: open token of account %s: %w", id, err)
	}
	return opened{Session: p.Open(id, secret), sealed: sec.RefreshToken}, nil
}

// granted marks the account reconnect (ErrReconnect) when its provider refused the secret the session was opened with.
func (s *Syncer) granted(ctx context.Context, acc q.CalendarAccount, sess opened, err error) error {
	switch {
	case errors.Is(err, provider.ErrInvalidGrant):
		return s.markReconnect(ctx, acc, sess.sealed)
	case errors.Is(err, provider.ErrRefused):
		return &refusedError{err: err, acc: acc, sealed: sess.sealed}
	}
	return err
}

// refusedError is a provider.ErrRefused with what the loop needs when it goes on (refused).
type refusedError struct {
	err    error
	acc    q.CalendarAccount
	sealed []byte
}

func (e *refusedError) Error() string { return e.err.Error() }
func (e *refusedError) Unwrap() error { return e.err }

// refused marks an account whose address keeps refusing (a link that stopped working) reconnect, so the person is
// asked for a new one; false while its last success is less than RefusedAfter ago, for it may pass.
func (s *Syncer) refused(ctx context.Context, err error) bool {
	var re *refusedError
	if !errors.As(err, &re) {
		return false
	}
	last := re.acc.CreatedAt.Time
	if re.acc.LastSyncedAt.Valid {
		last = re.acc.LastSyncedAt.Time
	}
	return s.Now().Sub(last) >= RefusedAfter && errors.Is(s.markReconnect(ctx, re.acc, re.sealed), ErrReconnect)
}

// attempt records a fetch attempt of the account (the 6-hour unreachable rule).
func (s *Syncer) attempt(ctx context.Context, acc q.CalendarAccount) {
	if err := q.New(s.Pool).SetCalendarAccountAttempt(ctx, q.SetCalendarAccountAttemptParams{AccountID: acc.ID,
		At: pgtype.Timestamptz{Time: s.Now(), Valid: true}}); err != nil {
		s.log().Warn("calendar fetch attempt not recorded", "account", uuid.UUID(acc.ID.Bytes), "err", err)
	}
}

// errSecretReplaced: the secret a provider refused is no longer the account's; the job runs again with the new one.
var errSecretReplaced = errors.New("syncer: the account's secret was replaced meanwhile")

// markReconnect sets the account's state to reconnect and returns ErrReconnect (or ErrGone), unless the account has
// another secret than the refused one by now (errSecretReplaced).
func (s *Syncer) markReconnect(ctx context.Context, acc q.CalendarAccount, sealed []byte) error {
	id := uuid.UUID(acc.ID.Bytes)
	err := s.Engine.ApplySystemFn(ctx, uuid.UUID(acc.WorkspaceID.Bytes), func(ctx context.Context, tx *engine.SystemTx) error {
		sec, err := tx.Queries().GetCalendarAccountSecret(ctx, acc.ID)
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrGone
		}
		if err != nil {
			return fmt.Errorf("syncer: load token: %w", err)
		}
		if !bytes.Equal(sec.RefreshToken, sealed) {
			return errSecretReplaced
		}
		return tx.Apply(ctx, []*pb.Mutation{accountUpdate(id, &pb.CalendarAccount{State: pb.CalendarAccountState_CALENDAR_ACCOUNT_STATE_RECONNECT}, "state")})
	})
	if err != nil {
		return gone(err)
	}
	s.log().Info("calendar account needs reconnecting", "account", id)
	return ErrReconnect
}

func accountUpdate(id uuid.UUID, m *pb.CalendarAccount, paths ...string) *pb.Mutation {
	return &pb.Mutation{Entity: pb.EntityKind_ENTITY_KIND_CALENDAR_ACCOUNT, Id: id.String(), Op: pb.Op_OP_UPDATE,
		Mask: &fieldmaskpb.FieldMask{Paths: paths}, Patch: &pb.Mutation_CalendarAccount{CalendarAccount: m}}
}

func calendarUpdate(id pgtype.UUID, m *pb.ExternalCalendar, paths ...string) *pb.Mutation {
	return &pb.Mutation{Entity: pb.EntityKind_ENTITY_KIND_EXTERNAL_CALENDAR, Id: uuid.UUID(id.Bytes).String(), Op: pb.Op_OP_UPDATE,
		Mask: &fieldmaskpb.FieldMask{Paths: paths}, Patch: &pb.Mutation_ExternalCalendar{ExternalCalendar: m}}
}

// synced is the account's update after a successful fetch: state ok and last_synced_at now; nil
// when it is ok and synced within syncedEvery (a fetch every few seconds writes no delta).
func (s *Syncer) synced(acc q.CalendarAccount) *pb.Mutation {
	now := s.Now()
	if acc.State == calendar.StateOK && acc.LastSyncedAt.Valid && now.Sub(acc.LastSyncedAt.Time) < syncedEvery {
		return nil
	}
	return accountUpdate(uuid.UUID(acc.ID.Bytes), &pb.CalendarAccount{State: pb.CalendarAccountState_CALENDAR_ACCOUNT_STATE_OK,
		LastSyncedAt: timestamppb.New(now)}, "state", "last_synced_at")
}

// window is the account owner's window now.
func (s *Syncer) window(ctx context.Context, ws pgtype.UUID) model.Window {
	zone, err := q.New(s.Pool).OwnerTimezone(ctx, ws)
	loc, ok := planner.LoadZone(zone)
	if err != nil || !ok || zone == "" {
		loc = time.UTC
	}
	return model.WindowAt(s.Now(), loc)
}

// SyncAccount fetches the account's calendar list and brings its calendars in line (spec §6.3 step
// 7): new calendars with their sources (and an events job when shown), changed ones updated, gone
// ones purged with their events. ErrGone when the account is gone, ErrReconnect when the grant is.
func (s *Syncer) SyncAccount(ctx context.Context, account uuid.UUID) error {
	qs := q.New(s.Pool)
	acc, err := qs.GetCalendarAccount(ctx, pgu(account))
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrGone
	}
	if err != nil {
		return fmt.Errorf("syncer: load account: %w", err)
	}
	if acc.State == calendar.StateReconnect {
		return ErrReconnect
	}
	sess, err := s.open(ctx, acc)
	lister, ok := sess.Session.(provider.Lister)
	if ok || err != nil { // a fixed account's list is no fetch: it must not count as one that did not succeed
		s.attempt(ctx, acc)
	}
	if err != nil {
		return err
	}
	if !ok {
		// A fixed set of calendars, written by its connect: only the daily roll has to be kept.
		return s.due(ctx, qs, account, "roll", acc, s.NextRoll(ctx, acc.WorkspaceID))
	}
	list, err := lister.Calendars(ctx)
	if err != nil {
		return s.granted(ctx, acc, sess, err)
	}
	rows, err := qs.ExternalCalendarsOfAccount(ctx, acc.ID)
	if err != nil {
		return fmt.Errorf("syncer: calendars: %w", err)
	}
	stored := make([]*pb.ExternalCalendar, len(rows))
	userColor := map[uuid.UUID]bool{}
	storedRow := map[string]q.ExternalCalendar{}
	for i, r := range rows {
		stored[i], _ = entity.ExternalCalendarToPB(r)
		userColor[uuid.UUID(r.ID.Bytes)] = r.ColorSetByUser
		storedRow[uuid.UUID(r.ID.Bytes).String()] = r
	}
	ws := uuid.UUID(acc.WorkspaceID.Bytes)
	muts, goneCals := diff.Calendars(ws, account, stored, list, userColor)
	for _, cal := range goneCals {
		if err := s.purgeCalendar(ctx, ws, pgu(cal), true); err != nil {
			return err
		}
	}
	byID := map[string]model.Calendar{}
	for _, c := range list {
		byID[model.CalendarID(account, c.ProviderID).String()] = c
	}
	err = s.Engine.ApplySystemFn(ctx, ws, func(ctx context.Context, tx *engine.SystemTx) error {
		if err := tx.Apply(ctx, muts); err != nil {
			return err
		}
		tqs := tx.Queries()
		for _, m := range muts {
			c := byID[m.Id]
			id := uuid.MustParse(m.Id)
			switch m.Op {
			case pb.Op_OP_CREATE:
				if err := tqs.InsertExternalCalendarSource(ctx, q.InsertExternalCalendarSourceParams{CalendarID: pgu(id),
					AccountID: acc.ID, ProviderID: c.ProviderID, Tz: c.Zone}); err != nil {
					return fmt.Errorf("syncer: calendar source: %w", err)
				}
				if !m.GetExternalCalendar().GetHidden() {
					if err := s.due(ctx, tqs, id, "events", acc); err != nil {
						return err
					}
				}
			case pb.Op_OP_UPDATE:
				// Sharing that crosses the free/busy line (spec §8): the stored sources were read under the old
				// access, so the calendar is fetched whole again (no sync token) and its events job made due.
				was, now := storedRow[m.Id].Access == calendar.AccessFreeBusy, m.GetExternalCalendar().GetAccess() == pb.CalendarAccess_CALENDAR_ACCESS_FREE_BUSY
				if slices.Contains(m.GetMask().GetPaths(), "access") && was != now {
					if err := tqs.SetExternalCalendarSyncToken(ctx, q.SetExternalCalendarSyncTokenParams{CalendarID: pgu(id)}); err != nil {
						return fmt.Errorf("syncer: calendar sync token: %w", err)
					}
					if storedRow[m.Id].LoadState != calendar.LoadOff {
						if err := s.due(ctx, tqs, id, "events", acc); err != nil {
							return err
						}
					}
				}
			}
		}
		for _, c := range list {
			id := model.CalendarID(account, c.ProviderID)
			if err := tqs.SetExternalCalendarSourceZone(ctx, q.SetExternalCalendarSourceZoneParams{CalendarID: pgu(id), Tz: c.Zone}); err != nil {
				return fmt.Errorf("syncer: calendar zone: %w", err)
			}
		}
		if err := s.due(ctx, tqs, account, "roll", acc, s.NextRoll(ctx, acc.WorkspaceID)); err != nil {
			return err
		}
		if m := s.synced(acc); m != nil {
			return tx.Apply(ctx, []*pb.Mutation{m})
		}
		return nil
	})
	return gone(err)
}

// NextRoll is when ws's next daily roll runs: the next midnight in the owner's zone, plus five
// minutes.
func (s *Syncer) NextRoll(ctx context.Context, ws pgtype.UUID) time.Time {
	loc := s.window(ctx, ws).From.Location()
	n := s.Now().In(loc)
	return time.Date(n.Year(), n.Month(), n.Day()+1, 0, 5, 0, 0, loc)
}

// due upserts a job (kind on target) of acc's, due at the given time (now when omitted).
func (s *Syncer) due(ctx context.Context, qs *q.Queries, target uuid.UUID, kind string, acc q.CalendarAccount, at ...time.Time) error {
	when := s.Now()
	if len(at) > 0 {
		when = at[0]
	}
	if err := qs.UpsertCalendarJob(ctx, q.UpsertCalendarJobParams{TargetID: pgu(target), Kind: kind, WorkspaceID: acc.WorkspaceID,
		AccountID: acc.ID, DueAt: pgtype.Timestamptz{Time: when, Valid: true}}); err != nil {
		return fmt.Errorf("syncer: %s job: %w", kind, err)
	}
	return nil
}

// purgeCalendar purges a calendar's events in chunks, then (whole) the calendar itself.
func (s *Syncer) purgeCalendar(ctx context.Context, ws uuid.UUID, cal pgtype.UUID, whole bool) error {
	ids, err := q.New(s.Pool).ExternalEventIDsOfCalendars(ctx, []pgtype.UUID{cal})
	if err != nil {
		return fmt.Errorf("syncer: events of a calendar: %w", err)
	}
	muts := make([]*pb.Mutation, len(ids))
	for i, id := range ids {
		muts[i] = &pb.Mutation{Entity: pb.EntityKind_ENTITY_KIND_EXTERNAL_EVENT, Id: uuid.UUID(id.Bytes).String(), Op: pb.Op_OP_PURGE}
	}
	if whole {
		muts = append(muts, &pb.Mutation{Entity: pb.EntityKind_ENTITY_KIND_EXTERNAL_CALENDAR, Id: uuid.UUID(cal.Bytes).String(), Op: pb.Op_OP_PURGE})
	}
	for _, c := range diff.Chunks(muts, s.chunk()) {
		if err := s.Engine.ApplySystemFn(ctx, ws, func(ctx context.Context, tx *engine.SystemTx) error {
			if err := tx.Apply(ctx, c); err != nil {
				return err
			}
			return redactPurged(ctx, tx.Queries(), ws, c)
		}); err != nil {
			return gone(err)
		}
	}
	return nil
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

// SyncCalendar fetches a calendar's events (incrementally from its cursor, or everything: the provider
// says which), stores them as source events, expands them into the window and writes the
// differences in chunks; the last chunk's transaction stores the new cursor and marks the
// calendar loaded, so a failure in between fetches again from the old one. A calendar the provider no
// longer lists makes the account's list due. ErrGone when the calendar or account is gone.
func (s *Syncer) SyncCalendar(ctx context.Context, calendarID uuid.UUID) error {
	qs := q.New(s.Pool)
	cal, err := qs.GetExternalCalendar(ctx, pgu(calendarID))
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrGone
	}
	if err != nil {
		return fmt.Errorf("syncer: load calendar: %w", err)
	}
	acc, err := qs.GetCalendarAccount(ctx, cal.AccountID)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrGone
	}
	if err != nil {
		return fmt.Errorf("syncer: load account: %w", err)
	}
	if acc.State == calendar.StateReconnect {
		return ErrReconnect
	}
	src, err := qs.GetExternalCalendarSource(ctx, cal.ID)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrGone
	}
	if err != nil {
		return fmt.Errorf("syncer: load calendar source: %w", err)
	}
	s.attempt(ctx, acc)
	sess, err := s.open(ctx, acc)
	if err != nil {
		return err
	}
	window := s.window(ctx, acc.WorkspaceID)
	page, err := sess.Events(ctx, provider.EventsRequest{CalendarID: src.ProviderID, Zone: src.Tz, OwnerZone: window.From.Location().String(),
		BusyOnly: cal.Access == calendar.AccessFreeBusy, Cursor: src.EventsSyncToken.String, Since: window.From})
	if errors.Is(err, provider.ErrNotFound) {
		// Unshared or deleted at the provider: the list sync removes it.
		return s.due(ctx, qs, uuid.UUID(acc.ID.Bytes), "list", acc)
	}
	if err != nil {
		return s.granted(ctx, acc, sess, err)
	}
	if err := s.storeSource(ctx, cal.ID, page, window); err != nil {
		return err
	}
	return s.write(ctx, acc, cal, page.Cursor, page.Access, true)
}

// storeSource keeps a fetch's events: all of them replace the calendar's on a full fetch;
// otherwise the page's replaced items go first and each replaces its own row, and a cancelled master or one-off deletes its row and its
// series' exceptions. A one-off that ends before the window is not kept.
func (s *Syncer) storeSource(ctx context.Context, cal pgtype.UUID, page provider.EventsPage, w model.Window) error {
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("syncer: begin: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	qs := q.New(tx)
	if page.Full {
		if err := qs.DeleteAllSourceEvents(ctx, cal); err != nil {
			return fmt.Errorf("syncer: clear source: %w", err)
		}
	} else if len(page.Replaced) > 0 {
		if err := qs.DeleteSourceItems(ctx, q.DeleteSourceItemsParams{CalendarID: cal, Items: page.Replaced}); err != nil {
			return fmt.Errorf("syncer: clear replaced source: %w", err)
		}
	}
	p := q.UpsertSourceEventsParams{CalendarID: cal, UpdatedAt: pgtype.Timestamptz{Time: s.Now(), Valid: true}}
	var drop []string
	at := map[string]int{} // one row per event: a provider may name one twice, the later one counts
	for _, e := range page.Items {
		if e.Status == model.StatusCancelled && e.RecurringID == "" {
			drop = append(drop, e.ProviderID)
			continue
		}
		if e.RecurringID == "" && len(e.Recurrence) == 0 && endsBefore(e, w) {
			drop = append(drop, e.ProviderID)
			continue
		}
		data, err := json.Marshal(e)
		if err != nil {
			return err
		}
		if i, ok := at[e.ProviderID]; ok {
			p.RecurringIds[i], p.OriginalStarts[i], p.Statuses[i], p.Datas[i], p.Items[i] = e.RecurringID, e.OriginalStart, e.Status, data, e.Item
			continue
		}
		at[e.ProviderID] = len(p.ProviderIds)
		p.Items = append(p.Items, e.Item)
		p.ProviderIds = append(p.ProviderIds, e.ProviderID)
		p.RecurringIds = append(p.RecurringIds, e.RecurringID)
		p.OriginalStarts = append(p.OriginalStarts, e.OriginalStart)
		p.Statuses = append(p.Statuses, e.Status)
		p.Datas = append(p.Datas, data)
	}
	if len(drop) > 0 {
		if err := qs.DeleteSourceEvents(ctx, q.DeleteSourceEventsParams{CalendarID: cal, ProviderIds: drop}); err != nil {
			return fmt.Errorf("syncer: delete source: %w", err)
		}
	}
	if len(p.ProviderIds) > 0 {
		if err := qs.UpsertSourceEvents(ctx, p); err != nil {
			return fmt.Errorf("syncer: store source: %w", err)
		}
	}
	return tx.Commit(ctx)
}

func endsBefore(e model.SourceEvent, w model.Window) bool {
	if e.AllDay {
		d, err := time.ParseInLocation(time.DateOnly, e.EndDate, w.From.Location())
		return err == nil && !d.AddDate(0, 0, 1).After(w.From)
	}
	return !e.End.After(w.From)
}

// write expands the calendar's source events into the window and writes the differences; the last
// transaction stores syncToken and access (when not empty), the load state and, after a fetch (fetched), the
// account's synced mark (the roll fetches nothing and marks nothing).
func (s *Syncer) write(ctx context.Context, acc q.CalendarAccount, cal q.ExternalCalendar, syncToken, access string, fetched bool) error {
	qs := q.New(s.Pool)
	datas, err := qs.SourceEventsOfCalendar(ctx, cal.ID)
	if err != nil {
		return fmt.Errorf("syncer: source events: %w", err)
	}
	src := make([]model.SourceEvent, 0, len(datas))
	for _, d := range datas {
		var e model.SourceEvent
		if err := json.Unmarshal(d, &e); err != nil {
			return fmt.Errorf("syncer: source event of calendar %s: %w", uuid.UUID(cal.ID.Bytes), err)
		}
		src = append(src, e)
	}
	ws := uuid.UUID(cal.WorkspaceID.Bytes)
	state := pb.CalendarLoadState_CALENDAR_LOAD_STATE_LOADED
	within, cancel := context.WithTimeout(ctx, expandWithin)
	defer cancel()
	occ, err := expand.Within(within, uuid.UUID(cal.ID.Bytes), src, s.window(ctx, cal.WorkspaceID), s.maxOccurrences())
	if errors.Is(err, expand.ErrTooMany) {
		state, occ = pb.CalendarLoadState_CALENDAR_LOAD_STATE_TOO_LARGE, nil
	} else if err != nil {
		return err
	}
	rows, err := qs.ExternalEventsOfCalendar(ctx, cal.ID)
	if err != nil {
		return fmt.Errorf("syncer: stored events: %w", err)
	}
	stored := make([]*pb.ExternalEvent, len(rows))
	for i, r := range rows {
		stored[i], _ = entity.ExternalEventToPB(r)
	}
	chunks := diff.Chunks(diff.Events(ws, stored, occ), s.chunk())
	if len(chunks) == 0 {
		chunks = [][]*pb.Mutation{nil}
	}
	stateName := map[pb.CalendarLoadState]string{pb.CalendarLoadState_CALENDAR_LOAD_STATE_LOADED: calendar.LoadLoaded,
		pb.CalendarLoadState_CALENDAR_LOAD_STATE_TOO_LARGE: calendar.LoadTooLarge}[state]
	for i, c := range chunks {
		last := i == len(chunks)-1
		err := s.Engine.ApplySystemFn(ctx, ws, func(ctx context.Context, tx *engine.SystemTx) error {
			muts := c
			if last {
				if cal.LoadState != stateName {
					muts = append(muts, calendarUpdate(cal.ID, &pb.ExternalCalendar{LoadState: state}, "load_state"))
				}
				if access != "" && access != cal.Access {
					muts = append(muts, calendarUpdate(cal.ID, &pb.ExternalCalendar{Access: accesses[access]}, "access"))
				}
				if m := s.synced(acc); m != nil && fetched {
					muts = append(muts, m)
				}
			}
			if err := tx.Apply(ctx, muts); err != nil {
				return err
			}
			if last && syncToken != "" {
				return tx.Queries().SetExternalCalendarSyncToken(ctx, q.SetExternalCalendarSyncTokenParams{CalendarID: cal.ID,
					EventsSyncToken: pgtype.Text{String: syncToken, Valid: true}})
			}
			return nil
		})
		if err != nil {
			return s.goneUnlessThere(ctx, cal.ID, err)
		}
	}
	return nil
}

// Roll re-expands every loaded calendar of the account into today's window from the stored source
// events, with no provider call (spec §6.3, the daily roll). The loop makes the next roll due
// (NextRoll).
func (s *Syncer) Roll(ctx context.Context, account uuid.UUID) error {
	qs := q.New(s.Pool)
	acc, err := qs.GetCalendarAccount(ctx, pgu(account))
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrGone
	}
	if err != nil {
		return fmt.Errorf("syncer: load account: %w", err)
	}
	// Past the 7-day drop a reconnect account's events are gone on purpose: re-expanding its kept sources would bring
	// them back every night (until a reconnect fetches again).
	if acc.State == calendar.StateReconnect && (!acc.LastSyncedAt.Valid || !acc.LastSyncedAt.Time.After(s.Now().Add(-ReconnectDrop))) {
		return ErrReconnect
	}
	cals, err := qs.ExternalCalendarsOfAccount(ctx, acc.ID)
	if err != nil {
		return fmt.Errorf("syncer: calendars: %w", err)
	}
	for _, c := range cals {
		// Only a calendar that has loaded: one still loading has no sources yet, and a roll would mark it loaded empty.
		if c.LoadState != calendar.LoadLoaded && c.LoadState != calendar.LoadTooLarge {
			continue
		}
		if err := s.write(ctx, acc, c, "", "", false); err != nil {
			return err
		}
	}
	return nil
}
