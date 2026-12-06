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
	"todopia/server/internal/planner/task"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

// ExternalEventRow is the row type of the external_event entity: one occurrence (ADR 0045).
type ExternalEventRow struct {
	calendar.Event
	CreatedAt, UpdatedAt time.Time
}

// ID implements Row.
func (r ExternalEventRow) ID() uuid.UUID { return r.Event.ID }

// Kind implements Row.
func (ExternalEventRow) Kind() pb.EntityKind { return pb.EntityKind_ENTITY_KIND_EXTERNAL_EVENT }

// ExternalEventCodec is the Entity of kind external_event: the server writes it; every client
// mutation is CodeForbidden; never trashed; a CREATE needs its calendar in the workspace
// (CodeNotFound).
type ExternalEventCodec struct{}

var externalEventMask = maskRules{
	createOnly: set("calendar_id"),
	allowed: set("title", "schedule_kind", "start_date", "end_date", "start_at", "end_at", "tz", "location", "description",
		"conference_url", "html_link", "response", "busy_only", "kind", "color", "recurring"),
	owned: set("id", "workspace_id", "created_at", "updated_at"),
}

// Kind implements Entity.
func (ExternalEventCodec) Kind() pb.EntityKind { return pb.EntityKind_ENTITY_KIND_EXTERNAL_EVENT }

func asExternalEvent(r Row) (*ExternalEventRow, error) {
	switch v := r.(type) {
	case nil:
		return nil, nil
	case ExternalEventRow:
		return &v, nil
	default:
		return nil, wrongRow("external_event", r)
	}
}

func externalEventFromDB(r q.ExternalEvent) ExternalEventRow {
	return ExternalEventRow{
		Event: calendar.Event{
			ID: goUUID(r.ID), WorkspaceID: goUUID(r.WorkspaceID), CalendarID: goUUID(r.CalendarID), Title: r.Title,
			ScheduleKind: task.ScheduleKind(r.ScheduleKind), StartDate: goDatep(r.StartDate), EndDate: goDatep(r.EndDate),
			StartAt: goTSp(r.StartAt), EndAt: goTSp(r.EndAt), TZ: r.Tz, Location: r.Location, Description: r.Description,
			ConferenceURL: r.ConferenceUrl, HTMLLink: r.HtmlLink, Response: r.Response, Kind: r.Kind, Color: r.Color,
			BusyOnly: r.BusyOnly, Recurring: r.Recurring,
		},
		CreatedAt: goTS(r.CreatedAt), UpdatedAt: goTS(r.UpdatedAt),
	}
}

// Load implements Entity.
func (ExternalEventCodec) Load(ctx context.Context, tx pgx.Tx, ws, id uuid.UUID) (Row, bool, error) {
	r, err := q.New(tx).GetExternalEvent(ctx, pgUUID(id))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, fmt.Errorf("load external_event: %w", err)
	}
	if goUUID(r.WorkspaceID) != ws {
		return nil, false, nil
	}
	return externalEventFromDB(r), true, nil
}

// Merge implements Entity.
func (ExternalEventCodec) Merge(cur Row, patch proto.Message, mask []string, ws, id uuid.UUID) (Row, error) {
	create := cur == nil
	ev := ExternalEventRow{Event: calendar.Event{ID: id, WorkspaceID: ws}}
	if !create {
		v, err := asExternalEvent(cur)
		if err != nil {
			return nil, err
		}
		ev = *v
	}
	if e := externalEventMask.check("external_event", mask, create); e != nil {
		return nil, e
	}
	p, e := patchAs[*pb.ExternalEvent]("external_event", patch, mask)
	if e != nil {
		return nil, e
	}
	bad := func(path string, err error) (Row, error) {
		return nil, planner.Reject(planner.CodeInvalid, "external_event field %q: %v", path, err)
	}
	var err error
	for _, path := range mask {
		switch path {
		case "calendar_id":
			if ev.CalendarID, err = parseUUID(path, p.GetCalendarId()); err != nil {
				return bad(path, err)
			}
		case "title":
			ev.Title = p.GetTitle()
		case "schedule_kind":
			k, ok := scheduleKindFromPB(p.GetScheduleKind())
			if !ok {
				return nil, planner.Reject(planner.CodeInvalid, "external_event schedule_kind %v is unknown", p.GetScheduleKind())
			}
			ev.ScheduleKind = k
		case "start_date":
			if ev.StartDate, err = parseDatep(p.GetStartDate()); err != nil {
				return bad(path, err)
			}
		case "end_date":
			if ev.EndDate, err = parseDatep(p.GetEndDate()); err != nil {
				return bad(path, err)
			}
		case "start_at":
			if ev.StartAt, err = goTSpb(path, p.GetStartAt()); err != nil {
				return bad(path, err)
			}
		case "end_at":
			if ev.EndAt, err = goTSpb(path, p.GetEndAt()); err != nil {
				return bad(path, err)
			}
		case "tz":
			ev.TZ = p.GetTz()
		case "location":
			ev.Location = p.GetLocation()
		case "description":
			ev.Description = p.GetDescription()
		case "conference_url":
			ev.ConferenceURL = p.GetConferenceUrl()
		case "html_link":
			ev.HTMLLink = p.GetHtmlLink()
		case "response":
			ev.Response = eventResponses.db(p.GetResponse())
		case "busy_only":
			ev.BusyOnly = p.GetBusyOnly()
		case "kind":
			ev.Event.Kind = eventKinds.db(p.GetKind())
		case "color":
			ev.Color = p.GetColor()
		case "recurring":
			ev.Recurring = p.GetRecurring()
		}
	}
	return ev, nil
}

// SetTrash implements Entity: never trashed.
func (ExternalEventCodec) SetTrash(Row, *time.Time, *uuid.UUID, time.Time) (Row, error) {
	return nil, neverTrashed("external_event")
}

// Validate implements Entity.
func (ExternalEventCodec) Validate(ctx context.Context, tx pgx.Tx, ws uuid.UUID, prev, next Row, op planner.Op, now time.Time) (Row, error) {
	n, err := asExternalEvent(next)
	if err != nil || n == nil {
		return nil, errors.Join(err, errors.New("entity: Validate needs an external_event row"))
	}
	if e := externalOp(ctx, "external_event", op); e != nil {
		return nil, e
	}
	switch op {
	case planner.OpPurge:
		return *n, nil
	case planner.OpCreate:
		if prev != nil {
			return nil, planner.Reject(planner.CodeInvalid, "id %s is already in use", n.Event.ID)
		}
		cal, err := q.New(tx).GetExternalCalendar(ctx, pgUUID(n.CalendarID))
		switch {
		case errors.Is(err, pgx.ErrNoRows) || (err == nil && goUUID(cal.WorkspaceID) != ws):
			return nil, planner.Reject(planner.CodeNotFound, "external calendar %s not found", n.CalendarID)
		case err != nil:
			return nil, fmt.Errorf("load external calendar: %w", err)
		}
	}
	stamp(&n.CreatedAt, &n.UpdatedAt, op, now)
	if e := calendar.ValidateEvent(n.Event); e != nil {
		return nil, e
	}
	return *n, nil
}

// MayCascade implements CascadeChecker.
func (ExternalEventCodec) MayCascade(_, _ Row, _ planner.Op) bool { return false }

// Cascade implements Entity: none.
func (ExternalEventCodec) Cascade(context.Context, pgx.Tx, uuid.UUID, Row, Row, planner.Op) ([]Out, error) {
	return nil, nil
}

// Write implements Entity.
func (c ExternalEventCodec) Write(ctx context.Context, tx pgx.Tx, r Row, op planner.Op, existed bool) error {
	return c.WriteTo(ctx, q.New(tx), r, op, existed)
}

// WriteTo implements QueryWriter.
func (ExternalEventCodec) WriteTo(ctx context.Context, qs *q.Queries, r Row, op planner.Op, existed bool) error {
	ev, err := asExternalEvent(r)
	if err != nil || ev == nil {
		return errors.Join(err, errors.New("entity: Write needs an external_event row"))
	}
	switch {
	case op == planner.OpPurge:
		err = qs.DeleteExternalEvent(ctx, pgUUID(ev.Event.ID))
	case !existed:
		err = qs.InsertExternalEvent(ctx, q.InsertExternalEventParams{
			ID: pgUUID(ev.Event.ID), WorkspaceID: pgUUID(ev.WorkspaceID), CalendarID: pgUUID(ev.CalendarID), Title: ev.Title,
			ScheduleKind: string(ev.ScheduleKind), StartDate: pgDatep(ev.StartDate), EndDate: pgDatep(ev.EndDate),
			StartAt: pgTSp(ev.StartAt), EndAt: pgTSp(ev.EndAt), Tz: ev.TZ, Location: ev.Location, Description: ev.Description,
			ConferenceUrl: ev.ConferenceURL, HtmlLink: ev.HTMLLink, Response: ev.Response, BusyOnly: ev.BusyOnly,
			Kind: ev.Event.Kind, Color: ev.Color, Recurring: ev.Recurring, CreatedAt: pgTS(ev.CreatedAt), UpdatedAt: pgTS(ev.UpdatedAt),
		})
	default:
		err = qs.UpdateExternalEvent(ctx, q.UpdateExternalEventParams{
			ID: pgUUID(ev.Event.ID), Title: ev.Title, ScheduleKind: string(ev.ScheduleKind), StartDate: pgDatep(ev.StartDate),
			EndDate: pgDatep(ev.EndDate), StartAt: pgTSp(ev.StartAt), EndAt: pgTSp(ev.EndAt), Tz: ev.TZ, Location: ev.Location,
			Description: ev.Description, ConferenceUrl: ev.ConferenceURL, HtmlLink: ev.HTMLLink, Response: ev.Response,
			BusyOnly: ev.BusyOnly, Kind: ev.Event.Kind, Color: ev.Color, Recurring: ev.Recurring, UpdatedAt: pgTS(ev.UpdatedAt),
		})
	}
	if err != nil {
		return fmt.Errorf("write external_event: %w", err)
	}
	return nil
}

// Encode implements Entity.
func (ExternalEventCodec) Encode(r Row) ([]byte, error) {
	ev, err := asExternalEvent(r)
	if err != nil || ev == nil {
		return nil, errors.Join(err, errors.New("entity: Encode needs an external_event row"))
	}
	return proto.MarshalOptions{Deterministic: true}.Marshal(ToPBExternalEvent(*ev))
}

// EncodeChange implements ChangeEncoder.
func (ExternalEventCodec) EncodeChange(r Row, into *pb.Change) ([]byte, error) {
	ev, err := asExternalEvent(r)
	if err != nil || ev == nil {
		return nil, errors.Join(err, errors.New("entity: Encode needs an external_event row"))
	}
	m := ToPBExternalEvent(*ev)
	b, err := proto.MarshalOptions{Deterministic: true}.Marshal(m)
	if err != nil {
		return nil, err
	}
	into.Row = &pb.Change_ExternalEvent{ExternalEvent: m}
	return b, nil
}

// Restore implements Entity: never trashed.
func (ExternalEventCodec) Restore(context.Context, pgx.Tx, uuid.UUID, uuid.UUID, uuid.UUID, time.Time) ([]Row, *planner.Error, error) {
	return nil, neverTrashed("external_event"), nil
}

// ToPBExternalEvent converts an occurrence row to its protocol message (the calendars block's diff
// compares stored and new occurrences in this form).
func ToPBExternalEvent(ev ExternalEventRow) *pb.ExternalEvent {
	return &pb.ExternalEvent{
		Id: ev.Event.ID.String(), WorkspaceId: ev.WorkspaceID.String(), CalendarId: ev.CalendarID.String(), Title: ev.Title,
		ScheduleKind: scheduleKindToPB(ev.ScheduleKind), StartDate: dateString(ev.StartDate), EndDate: dateString(ev.EndDate),
		StartAt: pbTS(ev.StartAt), EndAt: pbTS(ev.EndAt), Tz: ev.TZ, Location: ev.Location, Description: ev.Description,
		ConferenceUrl: ev.ConferenceURL, HtmlLink: ev.HTMLLink, Response: eventResponses.pb(ev.Response),
		BusyOnly: ev.BusyOnly, Kind: eventKinds.pb(ev.Event.Kind), Color: ev.Color, Recurring: ev.Recurring,
		CreatedAt: pbTSv(ev.CreatedAt), UpdatedAt: pbTSv(ev.UpdatedAt),
	}
}

// ExternalEventToPB converts a stored row to its protocol message (bootstrap, the block's diff).
func ExternalEventToPB(r q.ExternalEvent) (*pb.ExternalEvent, error) {
	return ToPBExternalEvent(externalEventFromDB(r)), nil
}
