//go:build integration

package entity_test

import (
	"errors"
	"reflect"
	"testing"
	"time"

	"github.com/google/uuid"

	"todopia/server/internal/planner"
	"todopia/server/internal/planner/reminder"
	"todopia/server/internal/planner/settings"
	"todopia/server/internal/platform/db/q"
	"todopia/server/internal/sync/entity"
)

// mkSettings inserts a settings row directly (the server's provisioning path) and returns it.
func (e *env) mkSettings(ws, user uuid.UUID) settings.Settings {
	e.t.Helper()
	s := settings.Defaults(ws, user, uuid.New())
	s.CreatedAt, s.UpdatedAt = e.now, e.now
	if err := (entity.UserSettingsCodec{}).Write(e.ctx, e.tx, entity.UserSettingsRow{Settings: s}, planner.OpCreate, false); err != nil {
		e.t.Fatal(err)
	}
	return s
}

func (e *env) newUser() uuid.UUID {
	e.t.Helper()
	u := uuid.New()
	if _, err := e.queries.CreateUser(e.ctx, q.CreateUserParams{ID: pgUUID(u), Email: u.String() + "@example.com"}); err != nil {
		e.t.Fatal(err)
	}
	return u
}

func TestUserSettingsLoadWriteValidate(t *testing.T) {
	e := newEnv(t)
	c := entity.UserSettingsCodec{}
	owner, other := e.newUser(), e.newUser()
	s := e.mkSettings(e.ws, owner)
	foreign := e.mkSettings(e.ws2, other)

	if _, ok, err := c.Load(e.ctx, e.tx, e.ws, foreign.ID); err != nil || ok {
		t.Fatalf("cross-workspace load must be not found: %v %v", err, ok)
	}
	if _, ok, err := c.Load(e.ctx, e.tx, e.ws, uuid.New()); err != nil || ok {
		t.Fatalf("absent load: %v %v", err, ok)
	}
	prev, ok, err := c.Load(e.ctx, e.tx, e.ws, s.ID)
	if err != nil || !ok || !reflect.DeepEqual(prev.(entity.UserSettingsRow).Settings, s) {
		t.Fatalf("load: %v %v %+v want %+v", err, ok, prev, s)
	}

	asOwner := entity.WithActor(e.ctx, owner)
	patch := func(mut func(*settings.Settings)) entity.Row {
		n := s
		mut(&n)
		return entity.UserSettingsRow{Settings: n}
	}
	later := e.now.Add(time.Hour)

	// A valid update by the owner stamps updated_at and keeps created_at.
	out, err := c.Validate(asOwner, e.tx, e.ws, prev, patch(func(n *settings.Settings) {
		n.WeekStart, n.TitleCase, n.HideCompleted, n.CompletionSound, n.HighlightWeekends, n.CelebrationsOff, n.DayProgressTodayOnly, n.Motto, n.MottoHidden, n.HideNotes = 7, true, true, 2, true, true, true, "keep going", true, true
		n.Theme, n.ThemeLight, n.ThemeDark = "dark", "paper", "midnight"
		n.CursorSize, n.SidebarCovers, n.AppIcon = 3, 2, 3
		n.NightHidden, n.NightStartMin, n.NightEndMin = true, 60, 435
	}), planner.OpUpdate, later)
	if err != nil {
		t.Fatal(err)
	}
	got := out.(entity.UserSettingsRow).Settings
	if got.WeekStart != 7 || !got.TitleCase || !got.HideCompleted || got.CompletionSound != 2 || !got.HighlightWeekends || !got.CelebrationsOff || !got.DayProgressTodayOnly || got.Motto != "keep going" || !got.MottoHidden || !got.HideNotes || got.Theme != "dark" || got.ThemeLight != "paper" || got.ThemeDark != "midnight" || got.CursorSize != 3 || got.SidebarCovers != 2 || got.AppIcon != 3 || !got.NightHidden || got.NightStartMin != 60 || got.NightEndMin != 435 || !got.UpdatedAt.Equal(later) || !got.CreatedAt.Equal(e.now) {
		t.Fatalf("validated row: %+v", got)
	}
	if err := c.Write(e.ctx, e.tx, out, planner.OpUpdate, true); err != nil {
		t.Fatal(err)
	}
	if r, _, _ := c.Load(e.ctx, e.tx, e.ws, s.ID); !reflect.DeepEqual(r.(entity.UserSettingsRow).Settings, got) {
		t.Fatalf("stored row: %+v want %+v", r, got)
	}

	// The same update by another user is FORBIDDEN, before the values are looked at.
	_, err = c.Validate(entity.WithActor(e.ctx, other), e.tx, e.ws, prev, patch(func(n *settings.Settings) { n.DefaultDurationMin = 7 }), planner.OpUpdate, later)
	wantCode(t, "foreign actor", err, code(planner.CodeForbidden))
	_, err = c.Validate(asOwner, e.tx, e.ws, prev, patch(func(n *settings.Settings) { n.DefaultDurationMin = 7 }), planner.OpUpdate, later)
	wantCode(t, "bad value", err, code(planner.CodeInvalid))
	_, err = c.Validate(asOwner, e.tx, e.ws, prev, patch(func(n *settings.Settings) { n.CompletionSound = 0 }), planner.OpUpdate, later)
	wantCode(t, "completion_sound 0", err, code(planner.CodeInvalid))

	// CREATE / DELETE / PURGE are rejected whoever asks; they never need an actor.
	for name, op := range map[string]planner.Op{"create": planner.OpCreate, "delete": planner.OpDelete, "purge": planner.OpPurge} {
		_, err = c.Validate(asOwner, e.tx, e.ws, prev, patch(func(*settings.Settings) {}), op, later)
		wantCode(t, name, err, code(planner.CodeInvalid))
	}
	_, err = c.Validate(e.ctx, e.tx, e.ws, nil, patch(func(*settings.Settings) {}), planner.OpCreate, later)
	wantCode(t, "create without actor", err, code(planner.CodeInvalid))

	// RESTORE is rejected by the codec.
	_, rej, err := c.Restore(e.ctx, e.tx, e.ws, s.ID, uuid.New(), later)
	if err != nil || rej == nil || rej.Code != planner.CodeInvalid {
		t.Fatalf("restore: %v %v", rej, err)
	}
}

// A missing actor on an UPDATE is a wiring bug: an error, never a reject (the engine would
// answer the client with a domain code for what is a server defect).
func TestUserSettingsValidateNeedsActor(t *testing.T) {
	e := newEnv(t)
	c := entity.UserSettingsCodec{}
	s := e.mkSettings(e.ws, e.newUser())
	row := entity.UserSettingsRow{Settings: s}
	_, err := c.Validate(e.ctx, e.tx, e.ws, row, row, planner.OpUpdate, e.now)
	var pe *planner.Error
	if err == nil || errors.As(err, &pe) {
		t.Fatalf("want a plain error, got %v", err)
	}
}

func TestUserSettingsWriteGuards(t *testing.T) {
	e := newEnv(t)
	c := entity.UserSettingsCodec{}
	s := settings.Defaults(e.ws, e.newUser(), uuid.New())
	if err := c.Write(e.ctx, e.tx, entity.UserSettingsRow{Settings: s}, planner.OpCreate, false); err == nil {
		t.Fatal("a row without created_at/updated_at was written")
	}
	s.CreatedAt, s.UpdatedAt = e.now, e.now
	if err := c.Write(e.ctx, e.tx, entity.UserSettingsRow{Settings: s}, planner.OpPurge, true); err == nil {
		t.Fatal("a purge was written")
	}
	rows, err := c.Cascade(e.ctx, e.tx, e.ws, nil, entity.UserSettingsRow{Settings: s}, planner.OpUpdate)
	if err != nil || rows != nil {
		t.Fatalf("cascade: %v %v", rows, err)
	}
}

// The reminder clock and the default lists (M5c A4, A5) round-trip through
// Write and Load; the jsonb columns hold the spec's shapes, "[]" when empty;
// a bad zone or a default of the wrong kind is INVALID.
func TestUserSettingsReminders(t *testing.T) {
	e := newEnv(t)
	c := entity.UserSettingsCodec{}
	owner := e.newUser()
	s := e.mkSettings(e.ws, owner)
	var tz, timed, allDay string
	if err := e.tx.QueryRow(e.ctx, `SELECT timezone, default_reminders_timed::text, default_reminders_all_day::text FROM user_settings WHERE id = $1`,
		pgUUID(s.ID)).Scan(&tz, &timed, &allDay); err != nil || tz != "" || timed != "[]" || allDay != "[]" {
		t.Fatalf("provisioned columns: %q %q %q %v", tz, timed, allDay, err)
	}
	prev := entity.UserSettingsRow{Settings: s}
	n := s
	n.Timezone = "Europe/Berlin"
	n.DefaultTimed = []reminder.Reminder{{Kind: reminder.Timed, BeforeMin: 30}, {Kind: reminder.Timed, BeforeMin: 15}}
	n.DefaultAllDay = []reminder.Reminder{{Kind: reminder.AllDay, DaysBefore: 1, Minute: 540}}
	asOwner := entity.WithActor(e.ctx, owner)
	out, err := c.Validate(asOwner, e.tx, e.ws, prev, entity.UserSettingsRow{Settings: n}, planner.OpUpdate, e.now)
	if err != nil {
		t.Fatal(err)
	}
	if err := c.Write(e.ctx, e.tx, out, planner.OpUpdate, true); err != nil {
		t.Fatal(err)
	}
	r, _, err := c.Load(e.ctx, e.tx, e.ws, s.ID)
	if err != nil || !reflect.DeepEqual(r.(entity.UserSettingsRow).Settings, out.(entity.UserSettingsRow).Settings) {
		t.Fatalf("stored row: %+v %v want %+v", r, err, out)
	}
	if err := e.tx.QueryRow(e.ctx, `SELECT timezone, default_reminders_timed::text, default_reminders_all_day::text FROM user_settings WHERE id = $1`,
		pgUUID(s.ID)).Scan(&tz, &timed, &allDay); err != nil || tz != "Europe/Berlin" ||
		timed != `[{"before_min": 30}, {"before_min": 15}]` || allDay != `[{"minute": 540, "days_before": 1}]` {
		t.Fatalf("stored columns: %q %q %q %v", tz, timed, allDay, err)
	}
	bad := n
	bad.Timezone = "Mars/Olympus"
	_, err = c.Validate(asOwner, e.tx, e.ws, prev, entity.UserSettingsRow{Settings: bad}, planner.OpUpdate, e.now)
	wantCode(t, "bad zone", err, code(planner.CodeInvalid))
	bad = n
	bad.DefaultTimed = []reminder.Reminder{{Kind: reminder.AllDay, Minute: 540}}
	_, err = c.Validate(asOwner, e.tx, e.ws, prev, entity.UserSettingsRow{Settings: bad}, planner.OpUpdate, e.now)
	wantCode(t, "wrong kind", err, code(planner.CodeInvalid))
}
