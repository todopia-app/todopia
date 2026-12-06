package entity

import (
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"google.golang.org/protobuf/types/known/timestamppb"

	"todopia/server/internal/planner/task"
)

func pgUUID(u uuid.UUID) pgtype.UUID { return pgtype.UUID{Bytes: u, Valid: true} }

func pgUUIDp(u *uuid.UUID) pgtype.UUID {
	if u == nil {
		return pgtype.UUID{}
	}
	return pgUUID(*u)
}

func goUUID(p pgtype.UUID) uuid.UUID { return uuid.UUID(p.Bytes) }

func goUUIDp(p pgtype.UUID) *uuid.UUID {
	if !p.Valid {
		return nil
	}
	u := goUUID(p)
	return &u
}

func pgTS(t time.Time) pgtype.Timestamptz { return pgtype.Timestamptz{Time: t, Valid: true} }

func pgTSp(t *time.Time) pgtype.Timestamptz {
	if t == nil {
		return pgtype.Timestamptz{}
	}
	return pgTS(*t)
}

func goTS(p pgtype.Timestamptz) time.Time { return p.Time.UTC() }

func goTSp(p pgtype.Timestamptz) *time.Time {
	if !p.Valid {
		return nil
	}
	t := goTS(p)
	return &t
}

func goDatep(p pgtype.Date) *task.Date {
	if !p.Valid {
		return nil
	}
	return &task.Date{Year: p.Time.Year(), Month: p.Time.Month(), Day: p.Time.Day()}
}

func pbTS(t *time.Time) *timestamppb.Timestamp {
	if t == nil {
		return nil
	}
	return timestamppb.New(*t)
}

func pbTSv(t time.Time) *timestamppb.Timestamp { return timestamppb.New(t) }

func pbUUIDp(u *uuid.UUID) string {
	if u == nil {
		return ""
	}
	return u.String()
}

// parseUUID parses a required id; an empty string yields uuid.Nil.
func parseUUID(field, s string) (uuid.UUID, error) {
	if s == "" {
		return uuid.Nil, nil
	}
	u, err := uuid.Parse(s)
	if err != nil {
		return uuid.Nil, fmt.Errorf("%s: invalid uuid %q", field, s)
	}
	return u, nil
}

// parseUUIDp parses an optional id; an empty string is null.
func parseUUIDp(field, s string) (*uuid.UUID, error) {
	if s == "" {
		return nil, nil
	}
	u, err := parseUUID(field, s)
	if err != nil {
		return nil, err
	}
	return &u, nil
}

// goTSpb converts a pb timestamp to a UTC time truncated to microseconds; nil is null.
func goTSpb(field string, ts *timestamppb.Timestamp) (*time.Time, error) {
	if ts == nil {
		return nil, nil
	}
	if err := ts.CheckValid(); err != nil {
		return nil, fmt.Errorf("%s: %w", field, err)
	}
	t := micro(ts.AsTime())
	return &t, nil
}

func sameID(a, b *uuid.UUID) bool {
	if a == nil || b == nil {
		return a == b
	}
	return *a == *b
}

// tsOrZero is goTSpb for non-null columns: a missing timestamp is the zero time.
func tsOrZero(field string, ts *timestamppb.Timestamp) (time.Time, error) {
	t, err := goTSpb(field, ts)
	if err != nil || t == nil {
		return time.Time{}, err
	}
	return *t, nil
}
