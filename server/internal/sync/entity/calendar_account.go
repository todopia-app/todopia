package entity

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"google.golang.org/protobuf/proto"

	"todopia/server/internal/planner"
	"todopia/server/internal/planner/calendar"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

// CalendarAccountRow is the row type of the calendar_account entity (ADR 0045). The block's
// server-only columns (the sealed token, the sync token, the channel) live in
// calendar_account_secret, which this codec never reads.
type CalendarAccountRow struct {
	calendar.Account
	CreatedAt, UpdatedAt time.Time
}

// ID implements Row.
func (r CalendarAccountRow) ID() uuid.UUID { return r.Account.ID }

// Kind implements Row.
func (CalendarAccountRow) Kind() pb.EntityKind { return pb.EntityKind_ENTITY_KIND_CALENDAR_ACCOUNT }

// CalendarAccountCodec is the Entity of kind calendar_account: the server writes it (WithSystem);
// every client mutation is CodeForbidden; never trashed; a PURGE needs its calendars gone first
// (CodeHasChildren).
type CalendarAccountCodec struct{}

var calendarAccountMask = maskRules{
	createOnly: set("user_id", "provider"),
	allowed:    set("email", "display_name", "state", "last_synced_at"),
	owned:      set("id", "workspace_id", "created_at", "updated_at"),
}

// Kind implements Entity.
func (CalendarAccountCodec) Kind() pb.EntityKind { return pb.EntityKind_ENTITY_KIND_CALENDAR_ACCOUNT }

func asCalendarAccount(r Row) (*CalendarAccountRow, error) {
	switch v := r.(type) {
	case nil:
		return nil, nil
	case CalendarAccountRow:
		return &v, nil
	default:
		return nil, wrongRow("calendar_account", r)
	}
}

func calendarAccountFromDB(r q.CalendarAccount) CalendarAccountRow {
	return CalendarAccountRow{
		Account: calendar.Account{
			ID: goUUID(r.ID), WorkspaceID: goUUID(r.WorkspaceID), UserID: goUUID(r.UserID), Provider: r.Provider,
			Email: r.Email, DisplayName: r.DisplayName, State: r.State, LastSyncedAt: goTSp(r.LastSyncedAt),
		},
		CreatedAt: goTS(r.CreatedAt), UpdatedAt: goTS(r.UpdatedAt),
	}
}

// Load implements Entity.
func (CalendarAccountCodec) Load(ctx context.Context, tx pgx.Tx, ws, id uuid.UUID) (Row, bool, error) {
	r, err := q.New(tx).GetCalendarAccount(ctx, pgUUID(id))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, fmt.Errorf("load calendar_account: %w", err)
	}
	if goUUID(r.WorkspaceID) != ws {
		return nil, false, nil
	}
	return calendarAccountFromDB(r), true, nil
}

// Merge implements Entity.
func (CalendarAccountCodec) Merge(cur Row, patch proto.Message, mask []string, ws, id uuid.UUID) (Row, error) {
	create := cur == nil
	a := CalendarAccountRow{Account: calendar.Account{ID: id, WorkspaceID: ws}}
	if !create {
		c, err := asCalendarAccount(cur)
		if err != nil {
			return nil, err
		}
		a = *c
	}
	if e := calendarAccountMask.check("calendar_account", mask, create); e != nil {
		return nil, e
	}
	p, e := patchAs[*pb.CalendarAccount]("calendar_account", patch, mask)
	if e != nil {
		return nil, e
	}
	for _, path := range mask {
		switch path {
		case "user_id":
			u, err := parseUUID(path, p.GetUserId())
			if err != nil {
				return nil, planner.Reject(planner.CodeInvalid, "calendar_account field %q: %v", path, err)
			}
			a.UserID = u
		case "provider":
			a.Provider = calendarProviders.db(p.GetProvider())
		case "email":
			a.Email = p.GetEmail()
		case "display_name":
			a.DisplayName = p.GetDisplayName()
		case "state":
			a.State = calendarAccountStates.db(p.GetState())
		case "last_synced_at":
			t, err := goTSpb(path, p.GetLastSyncedAt())
			if err != nil {
				return nil, planner.Reject(planner.CodeInvalid, "calendar_account field %q: %v", path, err)
			}
			a.LastSyncedAt = t
		}
	}
	return a, nil
}

// SetTrash implements Entity: never trashed.
func (CalendarAccountCodec) SetTrash(Row, *time.Time, *uuid.UUID, time.Time) (Row, error) {
	return nil, neverTrashed("calendar_account")
}

// Validate implements Entity.
func (CalendarAccountCodec) Validate(ctx context.Context, tx pgx.Tx, _ uuid.UUID, prev, next Row, op planner.Op, now time.Time) (Row, error) {
	n, err := asCalendarAccount(next)
	if err != nil || n == nil {
		return nil, errors.Join(err, errors.New("entity: Validate needs a calendar_account row"))
	}
	if e := externalOp(ctx, "calendar_account", op); e != nil {
		return nil, e
	}
	switch op {
	case planner.OpPurge:
		has, err := q.New(tx).CalendarAccountHasCalendars(ctx, pgUUID(n.Account.ID))
		if err != nil {
			return nil, fmt.Errorf("calendar_account children: %w", err)
		}
		if has {
			return nil, planner.Reject(planner.CodeHasChildren, "calendar account %s still has calendars", n.Account.ID)
		}
		return *n, nil
	case planner.OpCreate:
		if prev != nil {
			return nil, planner.Reject(planner.CodeInvalid, "id %s is already in use", n.Account.ID)
		}
	}
	stamp(&n.CreatedAt, &n.UpdatedAt, op, now)
	if e := calendar.ValidateAccount(n.Account); e != nil {
		return nil, e
	}
	return *n, nil
}

// MayCascade implements CascadeChecker.
func (CalendarAccountCodec) MayCascade(_, _ Row, _ planner.Op) bool { return false }

// Cascade implements Entity: none (the server purges children first).
func (CalendarAccountCodec) Cascade(context.Context, pgx.Tx, uuid.UUID, Row, Row, planner.Op) ([]Out, error) {
	return nil, nil
}

// Write implements Entity.
func (c CalendarAccountCodec) Write(ctx context.Context, tx pgx.Tx, r Row, op planner.Op, existed bool) error {
	return c.WriteTo(ctx, q.New(tx), r, op, existed)
}

// WriteTo implements QueryWriter.
func (CalendarAccountCodec) WriteTo(ctx context.Context, qs *q.Queries, r Row, op planner.Op, existed bool) error {
	a, err := asCalendarAccount(r)
	if err != nil || a == nil {
		return errors.Join(err, errors.New("entity: Write needs a calendar_account row"))
	}
	switch {
	case op == planner.OpPurge:
		err = qs.DeleteCalendarAccount(ctx, pgUUID(a.Account.ID))
	case !existed:
		err = qs.InsertCalendarAccount(ctx, q.InsertCalendarAccountParams{
			ID: pgUUID(a.Account.ID), WorkspaceID: pgUUID(a.WorkspaceID), UserID: pgUUID(a.UserID), Provider: a.Provider,
			Email: a.Email, DisplayName: a.DisplayName, State: a.State, LastSyncedAt: pgTSp(a.LastSyncedAt),
			CreatedAt: pgTS(a.CreatedAt), UpdatedAt: pgTS(a.UpdatedAt),
		})
	default:
		err = qs.UpdateCalendarAccount(ctx, q.UpdateCalendarAccountParams{
			ID: pgUUID(a.Account.ID), Email: a.Email, DisplayName: a.DisplayName, State: a.State,
			LastSyncedAt: pgTSp(a.LastSyncedAt), UpdatedAt: pgTS(a.UpdatedAt),
		})
	}
	if err != nil {
		return fmt.Errorf("write calendar_account: %w", err)
	}
	return nil
}

// Encode implements Entity.
func (CalendarAccountCodec) Encode(r Row) ([]byte, error) {
	a, err := asCalendarAccount(r)
	if err != nil || a == nil {
		return nil, errors.Join(err, errors.New("entity: Encode needs a calendar_account row"))
	}
	return proto.MarshalOptions{Deterministic: true}.Marshal(toPBCalendarAccount(*a))
}

// EncodeChange implements ChangeEncoder.
func (CalendarAccountCodec) EncodeChange(r Row, into *pb.Change) ([]byte, error) {
	a, err := asCalendarAccount(r)
	if err != nil || a == nil {
		return nil, errors.Join(err, errors.New("entity: Encode needs a calendar_account row"))
	}
	m := toPBCalendarAccount(*a)
	b, err := proto.MarshalOptions{Deterministic: true}.Marshal(m)
	if err != nil {
		return nil, err
	}
	into.Row = &pb.Change_CalendarAccount{CalendarAccount: m}
	return b, nil
}

// Restore implements Entity: never trashed.
func (CalendarAccountCodec) Restore(context.Context, pgx.Tx, uuid.UUID, uuid.UUID, uuid.UUID, time.Time) ([]Row, *planner.Error, error) {
	return nil, neverTrashed("calendar_account"), nil
}

func toPBCalendarAccount(a CalendarAccountRow) *pb.CalendarAccount {
	return &pb.CalendarAccount{
		Id: a.Account.ID.String(), WorkspaceId: a.WorkspaceID.String(), UserId: a.UserID.String(),
		Provider: calendarProviders.pb(a.Provider), Email: a.Email, DisplayName: a.DisplayName,
		State: calendarAccountStates.pb(a.State), LastSyncedAt: pbTS(a.LastSyncedAt),
		CreatedAt: pbTSv(a.CreatedAt), UpdatedAt: pbTSv(a.UpdatedAt),
	}
}

// CalendarAccountToPB converts a stored row to its protocol message (bootstrap).
func CalendarAccountToPB(r q.CalendarAccount) (*pb.CalendarAccount, error) {
	return toPBCalendarAccount(calendarAccountFromDB(r)), nil
}
