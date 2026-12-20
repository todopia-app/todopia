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

// ExternalCalendarRow is the row type of the external_calendar entity (ADR 0045). HiddenSince and
// ColorSetByUser are kept by this codec and never sent; the block's server-only columns (provider id,
// zone, sync token, channel) live in external_calendar_source, which this codec never reads.
type ExternalCalendarRow struct {
	calendar.Calendar
	CreatedAt, UpdatedAt time.Time
	// HiddenSince is when the calendar was hidden (the 30-day drop); nil while shown.
	HiddenSince *time.Time
	// ColorSetByUser: a client chose the colour, so the provider's no longer overrides it.
	ColorSetByUser bool
}

// ID implements Row.
func (r ExternalCalendarRow) ID() uuid.UUID { return r.Calendar.ID }

// Kind implements Row.
func (ExternalCalendarRow) Kind() pb.EntityKind { return pb.EntityKind_ENTITY_KIND_EXTERNAL_CALENDAR }

// ExternalCalendarCodec is the Entity of kind external_calendar: the server writes it; a client may
// only UPDATE hidden and color, and a link's name (planner/calendar.CheckClientUpdate, else CodeForbidden). Never
// trashed; a PURGE needs its events gone first (CodeHasChildren).
type ExternalCalendarCodec struct{}

var externalCalendarMask = maskRules{
	createOnly: set("account_id"),
	allowed:    set("name", "color", "hidden", "primary", "access", "load_state", "sort_key"),
	owned:      set("id", "workspace_id", "created_at", "updated_at"),
}

// Kind implements Entity.
func (ExternalCalendarCodec) Kind() pb.EntityKind { return pb.EntityKind_ENTITY_KIND_EXTERNAL_CALENDAR }

func asExternalCalendar(r Row) (*ExternalCalendarRow, error) {
	switch v := r.(type) {
	case nil:
		return nil, nil
	case ExternalCalendarRow:
		return &v, nil
	default:
		return nil, wrongRow("external_calendar", r)
	}
}

func externalCalendarFromDB(r q.ExternalCalendar) ExternalCalendarRow {
	return ExternalCalendarRow{
		Calendar: calendar.Calendar{
			ID: goUUID(r.ID), WorkspaceID: goUUID(r.WorkspaceID), AccountID: goUUID(r.AccountID), Name: r.Name,
			Color: r.Color, Hidden: r.Hidden, Primary: r.IsPrimary, Access: r.Access, LoadState: r.LoadState, SortKey: r.SortKey,
		},
		CreatedAt: goTS(r.CreatedAt), UpdatedAt: goTS(r.UpdatedAt), HiddenSince: goTSp(r.HiddenSince),
		ColorSetByUser: r.ColorSetByUser,
	}
}

// Load implements Entity.
func (ExternalCalendarCodec) Load(ctx context.Context, tx pgx.Tx, ws, id uuid.UUID) (Row, bool, error) {
	r, err := q.New(tx).GetExternalCalendar(ctx, pgUUID(id))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, fmt.Errorf("load external_calendar: %w", err)
	}
	if goUUID(r.WorkspaceID) != ws {
		return nil, false, nil
	}
	return externalCalendarFromDB(r), true, nil
}

// Merge implements Entity.
func (ExternalCalendarCodec) Merge(cur Row, patch proto.Message, mask []string, ws, id uuid.UUID) (Row, error) {
	create := cur == nil
	c := ExternalCalendarRow{Calendar: calendar.Calendar{ID: id, WorkspaceID: ws}}
	if !create {
		v, err := asExternalCalendar(cur)
		if err != nil {
			return nil, err
		}
		c = *v
	}
	if e := externalCalendarMask.check("external_calendar", mask, create); e != nil {
		return nil, e
	}
	p, e := patchAs[*pb.ExternalCalendar]("external_calendar", patch, mask)
	if e != nil {
		return nil, e
	}
	for _, path := range mask {
		switch path {
		case "account_id":
			u, err := parseUUID(path, p.GetAccountId())
			if err != nil {
				return nil, planner.Reject(planner.CodeInvalid, "external_calendar field %q: %v", path, err)
			}
			c.AccountID = u
		case "name":
			c.Name = p.GetName()
		case "color":
			c.Color = p.GetColor()
		case "hidden":
			c.Hidden = p.GetHidden()
		case "primary":
			c.Primary = p.GetPrimary()
		case "access":
			c.Access = calendarAccesses.db(p.GetAccess())
		case "load_state":
			c.LoadState = calendarLoadStates.db(p.GetLoadState())
		case "sort_key":
			c.SortKey = p.GetSortKey()
		}
	}
	return c, nil
}

// SetTrash implements Entity: never trashed.
func (ExternalCalendarCodec) SetTrash(Row, *time.Time, *uuid.UUID, time.Time) (Row, error) {
	return nil, neverTrashed("external_calendar")
}

// Validate implements Entity. A client's UPDATE may change only hidden, color and a link's name; turning hidden on
// stamps hidden_since (now), off clears it, the same value keeps it; a client's colour sets
// color_set_by_user. The server's CREATE needs the account in the workspace (CodeNotFound); its
// PURGE needs the events gone (CodeHasChildren).
func (ExternalCalendarCodec) Validate(ctx context.Context, tx pgx.Tx, ws uuid.UUID, prev, next Row, op planner.Op, now time.Time) (Row, error) {
	n, err := asExternalCalendar(next)
	if err != nil || n == nil {
		return nil, errors.Join(err, errors.New("entity: Validate needs an external_calendar row"))
	}
	p, err := asExternalCalendar(prev)
	if err != nil {
		return nil, err
	}
	system := IsSystem(ctx)
	if !system && op == planner.OpUpdate && p != nil {
		provider := ""
		if n.Name != p.Name { // only a link's calendar may be renamed
			acc, err := q.New(tx).GetCalendarAccount(ctx, pgUUID(p.AccountID))
			if err != nil {
				return nil, fmt.Errorf("load calendar account: %w", err)
			}
			provider = acc.Provider
		}
		if e := calendar.CheckClientUpdate(p.Calendar, n.Calendar, provider); e != nil {
			return nil, e
		}
		if n.Color != p.Color {
			n.ColorSetByUser = true
		}
	} else if e := externalOp(ctx, "external_calendar", op); e != nil {
		return nil, e
	}
	qs := q.New(tx)
	switch op {
	case planner.OpPurge:
		has, err := qs.ExternalCalendarHasEvents(ctx, pgUUID(n.Calendar.ID))
		if err != nil {
			return nil, fmt.Errorf("external_calendar children: %w", err)
		}
		if has {
			return nil, planner.Reject(planner.CodeHasChildren, "calendar %s still has events", n.Calendar.ID)
		}
		return *n, nil
	case planner.OpCreate:
		if p != nil {
			return nil, planner.Reject(planner.CodeInvalid, "id %s is already in use", n.Calendar.ID)
		}
		acc, err := qs.GetCalendarAccount(ctx, pgUUID(n.AccountID))
		switch {
		case errors.Is(err, pgx.ErrNoRows) || (err == nil && goUUID(acc.WorkspaceID) != ws):
			return nil, planner.Reject(planner.CodeNotFound, "calendar account %s not found", n.AccountID)
		case err != nil:
			return nil, fmt.Errorf("load calendar account: %w", err)
		}
	}
	stamp(&n.CreatedAt, &n.UpdatedAt, op, now)
	switch {
	case !n.Hidden:
		n.HiddenSince = nil
	case p == nil || !p.Hidden || p.HiddenSince == nil:
		at := micro(now)
		n.HiddenSince = &at
	}
	if e := calendar.ValidateCalendar(n.Calendar); e != nil {
		return nil, e
	}
	return *n, nil
}

// MayCascade implements CascadeChecker.
func (ExternalCalendarCodec) MayCascade(_, _ Row, _ planner.Op) bool { return false }

// Cascade implements Entity: none (the server purges the events first).
func (ExternalCalendarCodec) Cascade(context.Context, pgx.Tx, uuid.UUID, Row, Row, planner.Op) ([]Out, error) {
	return nil, nil
}

// Write implements Entity.
func (c ExternalCalendarCodec) Write(ctx context.Context, tx pgx.Tx, r Row, op planner.Op, existed bool) error {
	return c.WriteTo(ctx, q.New(tx), r, op, existed)
}

// WriteTo implements QueryWriter.
func (ExternalCalendarCodec) WriteTo(ctx context.Context, qs *q.Queries, r Row, op planner.Op, existed bool) error {
	c, err := asExternalCalendar(r)
	if err != nil || c == nil {
		return errors.Join(err, errors.New("entity: Write needs an external_calendar row"))
	}
	switch {
	case op == planner.OpPurge:
		err = qs.DeleteExternalCalendar(ctx, pgUUID(c.Calendar.ID))
	case !existed:
		err = qs.InsertExternalCalendar(ctx, q.InsertExternalCalendarParams{
			ID: pgUUID(c.Calendar.ID), WorkspaceID: pgUUID(c.WorkspaceID), AccountID: pgUUID(c.AccountID), Name: c.Name,
			Color: c.Color, Hidden: c.Hidden, IsPrimary: c.Primary, Access: c.Access, LoadState: c.LoadState, SortKey: c.SortKey,
			CreatedAt: pgTS(c.CreatedAt), UpdatedAt: pgTS(c.UpdatedAt), HiddenSince: pgTSp(c.HiddenSince),
			ColorSetByUser: c.ColorSetByUser,
		})
	default:
		err = qs.UpdateExternalCalendar(ctx, q.UpdateExternalCalendarParams{
			ID: pgUUID(c.Calendar.ID), Name: c.Name, Color: c.Color, Hidden: c.Hidden, IsPrimary: c.Primary,
			Access: c.Access, LoadState: c.LoadState, SortKey: c.SortKey, UpdatedAt: pgTS(c.UpdatedAt),
			HiddenSince: pgTSp(c.HiddenSince), ColorSetByUser: c.ColorSetByUser,
		})
	}
	if err != nil {
		return fmt.Errorf("write external_calendar: %w", err)
	}
	return nil
}

// Encode implements Entity.
func (ExternalCalendarCodec) Encode(r Row) ([]byte, error) {
	c, err := asExternalCalendar(r)
	if err != nil || c == nil {
		return nil, errors.Join(err, errors.New("entity: Encode needs an external_calendar row"))
	}
	return proto.MarshalOptions{Deterministic: true}.Marshal(toPBExternalCalendar(*c))
}

// EncodeChange implements ChangeEncoder.
func (ExternalCalendarCodec) EncodeChange(r Row, into *pb.Change) ([]byte, error) {
	c, err := asExternalCalendar(r)
	if err != nil || c == nil {
		return nil, errors.Join(err, errors.New("entity: Encode needs an external_calendar row"))
	}
	m := toPBExternalCalendar(*c)
	b, err := proto.MarshalOptions{Deterministic: true}.Marshal(m)
	if err != nil {
		return nil, err
	}
	into.Row = &pb.Change_ExternalCalendar{ExternalCalendar: m}
	return b, nil
}

// Restore implements Entity: never trashed.
func (ExternalCalendarCodec) Restore(context.Context, pgx.Tx, uuid.UUID, uuid.UUID, uuid.UUID, time.Time) ([]Row, *planner.Error, error) {
	return nil, neverTrashed("external_calendar"), nil
}

func toPBExternalCalendar(c ExternalCalendarRow) *pb.ExternalCalendar {
	return &pb.ExternalCalendar{
		Id: c.Calendar.ID.String(), WorkspaceId: c.WorkspaceID.String(), AccountId: c.AccountID.String(), Name: c.Name,
		Color: c.Color, Hidden: c.Hidden, Primary: c.Primary, Access: calendarAccesses.pb(c.Access),
		LoadState: calendarLoadStates.pb(c.LoadState), SortKey: c.SortKey,
		CreatedAt: pbTSv(c.CreatedAt), UpdatedAt: pbTSv(c.UpdatedAt),
	}
}

// ExternalCalendarToPB converts a stored row to its protocol message (bootstrap).
func ExternalCalendarToPB(r q.ExternalCalendar) (*pb.ExternalCalendar, error) {
	return toPBExternalCalendar(externalCalendarFromDB(r)), nil
}
