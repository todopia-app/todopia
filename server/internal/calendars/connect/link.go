package connect

import (
	"context"
	"errors"
	"fmt"
	"net/url"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"google.golang.org/protobuf/types/known/fieldmaskpb"

	"todopia/server/internal/calendars/diff"
	"todopia/server/internal/calendars/ical"
	"todopia/server/internal/calendars/link"
	"todopia/server/internal/calendars/model"
	"todopia/server/internal/calendars/provider"
	"todopia/server/internal/planner/calendar"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/engine"
)

// Results of a link, beside Connected and Limit.
const (
	NotLink     Result = "not_link"
	NotHTTPS    Result = "not_https"
	WebPage     Result = "web_page"
	NotCalendar Result = "not_calendar"
	TooLarge    Result = "too_large"
	// Refused: the address answers that there is no calendar, or not for us.
	Refused Result = "refused"
	// Unreachable is every network failure alike, so an address cannot be used to look around a network.
	Unreachable Result = "unreachable"
	// Duplicate: another account of the person already has the link.
	Duplicate Result = "duplicate"
)

// linkResult is how a failed read of a link ends the connect.
func linkResult(err error) Result {
	for _, r := range []struct {
		err error
		res Result
	}{{link.ErrNotLink, NotLink}, {link.ErrNotHTTPS, NotHTTPS}, {link.ErrWebPage, WebPage}, {link.ErrNotCalendar, NotCalendar},
		{link.ErrTooLarge, TooLarge}, {provider.ErrRefused, Refused}} {
		if errors.Is(err, r.err) {
			return r.res
		}
	}
	return Unreachable
}

// readLink reads what a person pasted: its address to keep and the calendar behind it.
func (s *Service) readLink(ctx context.Context, ws uuid.UUID, raw string) (string, ical.File, Result) {
	address, err := link.Normalize(raw)
	if err != nil {
		return "", ical.File{}, linkResult(err)
	}
	zone, err := q.New(s.pool).OwnerTimezone(ctx, pgu(ws))
	if err != nil {
		zone = "" // UTC: only the times a file leaves without a zone
	}
	f, err := s.links.Read(ctx, address, zone)
	if err != nil {
		return "", ical.File{}, linkResult(err)
	}
	return address, f, Connected
}

// host names a link where the calendar has no name; the address itself is never shown.
func host(address string) string {
	u, err := url.Parse(address)
	if err != nil {
		return ""
	}
	return u.Hostname()
}

func access(f ical.File) string {
	if f.BusyOnly {
		return calendar.AccessFreeBusy
	}
	return calendar.AccessReader
}

// ConnectLink connects the calendar at an address for user in ws. The same address again refreshes the account
// it has.
func (s *Service) ConnectLink(ctx context.Context, user, ws uuid.UUID, raw string) (Result, error) {
	address, f, res := s.readLink(ctx, ws, raw)
	if res != Connected {
		return res, nil
	}
	name := f.Name
	if name == "" {
		name = host(address)
	}
	color := f.Color
	if color == "" {
		color = "blue"
	}
	return s.connected(ctx, user, ws, grant{provider: calendar.ProviderLink, subject: link.Subject(address), name: host(address), secret: address,
		fixed: &model.Calendar{ProviderID: link.CalendarID, Name: name, Color: color, Zone: f.Zone, Primary: true, Selected: true, Access: access(f)}})
}

// storeFixed writes a link's one calendar, shown, with its source and its first events job.
func (s *Service) storeFixed(ctx context.Context, tx *engine.SystemTx, ws, acc uuid.UUID, c model.Calendar) error {
	muts, _ := diff.Calendars(ws, acc, nil, []model.Calendar{c}, nil)
	if err := tx.Apply(ctx, muts); err != nil {
		return err
	}
	id := model.CalendarID(acc, c.ProviderID)
	if err := tx.Queries().InsertExternalCalendarSource(ctx, q.InsertExternalCalendarSourceParams{CalendarID: pgu(id), AccountID: pgu(acc),
		ProviderID: c.ProviderID, Tz: c.Zone}); err != nil {
		return fmt.Errorf("connect: calendar source: %w", err)
	}
	return s.due(ctx, tx.Queries(), id, "events", acc, ws)
}

// ReplaceLink gives user's link account another address: its calendar keeps its id, name, colour and switch, the next
// sync replaces its events. ErrNotFound when it is no link of the user's in ws.
func (s *Service) ReplaceLink(ctx context.Context, ws, user, account uuid.UUID, raw string) (Result, error) {
	if err := s.ownLink(ctx, q.New(s.pool), ws, user, account); err != nil {
		return "", err
	}
	address, f, res := s.readLink(ctx, ws, raw)
	if res != Connected {
		return res, nil
	}
	err := s.engine.ApplySystemFn(ctx, ws, func(ctx context.Context, tx *engine.SystemTx) error {
		qs := tx.Queries()
		if err := s.ownLink(ctx, qs, ws, user, account); err != nil { // under the lock: a disconnect may have won
			return err
		}
		other, err := qs.CalendarAccountBySubject(ctx, q.CalendarAccountBySubjectParams{UserID: pgu(user), Provider: calendar.ProviderLink, Subject: link.Subject(address)})
		if err == nil && uuid.UUID(other.AccountID.Bytes) != account {
			res = Duplicate
			return nil
		}
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return fmt.Errorf("connect: find account: %w", err)
		}
		sealed, keyID, err := s.box.Seal([]byte(address), account[:])
		if err != nil {
			return err
		}
		if err := qs.UpdateCalendarAccountSubject(ctx, q.UpdateCalendarAccountSubjectParams{AccountID: pgu(account), Subject: link.Subject(address),
			RefreshToken: sealed, TokenKeyID: keyID}); err != nil {
			return fmt.Errorf("connect: store secret: %w", err)
		}
		id := model.CalendarID(account, link.CalendarID)
		acc := pb.CalendarAccess_CALENDAR_ACCESS_READER
		if f.BusyOnly {
			acc = pb.CalendarAccess_CALENDAR_ACCESS_FREE_BUSY
		}
		if err := tx.Apply(ctx, []*pb.Mutation{
			{Entity: pb.EntityKind_ENTITY_KIND_CALENDAR_ACCOUNT, Id: account.String(), Op: pb.Op_OP_UPDATE,
				Mask: &fieldmaskpb.FieldMask{Paths: []string{"display_name", "state"}},
				Patch: &pb.Mutation_CalendarAccount{CalendarAccount: &pb.CalendarAccount{DisplayName: host(address),
					State: pb.CalendarAccountState_CALENDAR_ACCOUNT_STATE_OK}}},
			{Entity: pb.EntityKind_ENTITY_KIND_EXTERNAL_CALENDAR, Id: id.String(), Op: pb.Op_OP_UPDATE,
				Mask:  &fieldmaskpb.FieldMask{Paths: []string{"access"}},
				Patch: &pb.Mutation_ExternalCalendar{ExternalCalendar: &pb.ExternalCalendar{Access: acc}}},
		}); err != nil {
			return err
		}
		if err := qs.SetExternalCalendarSourceZone(ctx, q.SetExternalCalendarSourceZoneParams{CalendarID: pgu(id), Tz: f.Zone}); err != nil {
			return fmt.Errorf("connect: calendar zone: %w", err)
		}
		// Without a cursor the next sync reads the new file whole.
		if err := qs.SetExternalCalendarSyncToken(ctx, q.SetExternalCalendarSyncTokenParams{CalendarID: pgu(id), EventsSyncToken: pgtype.Text{}}); err != nil {
			return fmt.Errorf("connect: calendar cursor: %w", err)
		}
		return s.due(ctx, qs, id, "events", account, ws)
	})
	if err != nil || res != Connected {
		return res, err
	}
	if err := s.jobs.MakeDue(ctx, account); err != nil {
		s.log.Warn("calendar link: making its sync due failed", "account", account, "err", err)
	}
	return Connected, nil
}

// ownLink is ErrNotFound unless account is a link of user's in ws.
func (s *Service) ownLink(ctx context.Context, qs *q.Queries, ws, user, account uuid.UUID) error {
	a, err := qs.GetCalendarAccount(ctx, pgu(account))
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && (uuid.UUID(a.WorkspaceID.Bytes) != ws || uuid.UUID(a.UserID.Bytes) != user ||
		a.Provider != calendar.ProviderLink)) {
		return ErrNotFound
	}
	if err != nil {
		return fmt.Errorf("connect: load account: %w", err)
	}
	return nil
}
