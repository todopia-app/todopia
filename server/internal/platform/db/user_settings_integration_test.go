//go:build integration

package db_test

import (
	"context"
	"database/sql"
	"testing"

	"github.com/google/uuid"
	"github.com/pressly/goose/v3"

	"todopia/server/internal/platform/db"
	"todopia/server/internal/platform/db/dbtest"
	"todopia/server/migrations"
)

// A database migrated to 00008 and seeded with members gets one settings row per member from
// 00009, with the defaults and without any change row (clients re-bootstrap instead).
func TestUserSettingsBackfill(t *testing.T) {
	ctx := context.Background()
	u := dbtest.URL(t)
	sqlDB, err := sql.Open("pgx", u)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = sqlDB.Close() }()
	p, err := goose.NewProvider(goose.DialectPostgres, sqlDB, migrations.FS)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := p.UpTo(ctx, 8); err != nil {
		t.Fatalf("migrate to 8: %v", err)
	}

	type member struct{ ws, user uuid.UUID }
	members := []member{{uuid.New(), uuid.New()}, {uuid.New(), uuid.New()}}
	for _, m := range members {
		for _, st := range []struct {
			sql  string
			args []any
		}{
			{`INSERT INTO app_user (id, email) VALUES ($1, $2)`, []any{m.user, m.user.String() + "@example.com"}},
			{`INSERT INTO workspace (id, name, kind, owner_id, last_sync_id) VALUES ($1, 'w', 'personal', $2, 1)`, []any{m.ws, m.user}},
			{`INSERT INTO member (workspace_id, user_id, role) VALUES ($1, $2, 'owner')`, []any{m.ws, m.user}},
		} {
			if _, err := sqlDB.ExecContext(ctx, st.sql, st.args...); err != nil {
				t.Fatalf("%s: %v", st.sql, err)
			}
		}
	}

	if err := db.Migrate(ctx, u); err != nil {
		t.Fatalf("migrate to head: %v", err)
	}

	for _, m := range members {
		var week, format, dur int
		var titleCase, hideCompleted, highlightWeekends, celebrationsOff, dayProgressTodayOnly bool
		var motto string
		var mottoHidden, hideNotes bool
		var theme, themeLight, themeDark string
		var completionSound int
		var created, updated sql.NullTime
		err := sqlDB.QueryRowContext(ctx, `SELECT week_start, time_format, default_duration_min, title_case, hide_completed, completion_sound, highlight_weekends, celebrations_off, day_progress_today_only, motto, motto_hidden, hide_notes, theme, theme_light, theme_dark, created_at, updated_at
			FROM user_settings WHERE workspace_id = $1 AND user_id = $2`, m.ws, m.user).Scan(&week, &format, &dur, &titleCase, &hideCompleted, &completionSound, &highlightWeekends, &celebrationsOff, &dayProgressTodayOnly, &motto, &mottoHidden, &hideNotes, &theme, &themeLight, &themeDark, &created, &updated)
		if err != nil {
			t.Fatalf("member %v has no settings row: %v", m.user, err)
		}
		if week != 0 || format != 0 || dur != 60 || titleCase || hideCompleted || completionSound != 1 || highlightWeekends || celebrationsOff || dayProgressTodayOnly || motto != "" || mottoHidden || hideNotes || theme != "" || themeLight != "" || themeDark != "" || !created.Valid || !updated.Valid {
			t.Errorf("defaults: week %d format %d duration %d created %v updated %v", week, format, dur, created, updated)
		}
	}
	var rows, changes int
	if err := sqlDB.QueryRowContext(ctx, `SELECT count(*) FROM user_settings`).Scan(&rows); err != nil || rows != len(members) {
		t.Fatalf("settings rows = %d (%v), want %d", rows, err, len(members))
	}
	if err := sqlDB.QueryRowContext(ctx, `SELECT count(*) FROM changes`).Scan(&changes); err != nil || changes != 0 {
		t.Fatalf("the backfill wrote %d change rows (%v), want none", changes, err)
	}
}

func TestUserSettingsConstraints(t *testing.T) {
	ctx := context.Background()
	pool := dbtest.Pool(t)
	seedWorkspace(t, pool)
	insert := func(week, format, dur int) error {
		_, err := pool.Exec(ctx, `INSERT INTO user_settings (id, workspace_id, user_id, week_start, time_format, default_duration_min)
			VALUES (gen_random_uuid(), $1, $2, $3, $4, $5)`, wid, uid, week, format, dur)
		return err
	}
	for name, c := range map[string][3]int{
		"week_start 8": {8, 0, 60}, "week_start -1": {-1, 0, 60}, "time_format 3": {0, 3, 60},
		"duration 0": {0, 0, 0}, "duration 4": {0, 0, 4}, "duration 7": {0, 0, 7}, "duration 1445": {0, 0, 1445},
	} {
		if err := insert(c[0], c[1], c[2]); err == nil {
			t.Errorf("%s: accepted", name)
		} else {
			wantCode(t, err, checkViolation)
		}
	}
	if err := insert(7, 2, 1440); err != nil {
		t.Fatalf("the upper bounds: %v", err)
	}
	wantCode(t, insert(0, 0, 60), uniqueViolation) // one row per (workspace, user)
}

// 00039 (onboarding spec §5): onboarding_pending defaults to false, so every row that exists when it runs (and a client's
// cached copy without the field) means "no tour"; only a new account's row is written true (planner/settings.Defaults).
func TestMigrationOnboardingBackfill(t *testing.T) {
	ctx := context.Background()
	u := dbtest.URL(t)
	sqlDB, err := sql.Open("pgx", u)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = sqlDB.Close() }()
	p, err := goose.NewProvider(goose.DialectPostgres, sqlDB, migrations.FS)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := p.UpTo(ctx, 38); err != nil {
		t.Fatalf("migrate to 38: %v", err)
	}
	member := func() (uuid.UUID, uuid.UUID) {
		ws, user := uuid.New(), uuid.New()
		for _, st := range []struct {
			sql  string
			args []any
		}{
			{`INSERT INTO app_user (id, email) VALUES ($1, $2)`, []any{user, user.String() + "@example.com"}},
			{`INSERT INTO workspace (id, name, kind, owner_id, last_sync_id) VALUES ($1, 'w', 'personal', $2, 1)`, []any{ws, user}},
			{`INSERT INTO member (workspace_id, user_id, role) VALUES ($1, $2, 'owner')`, []any{ws, user}},
			{`INSERT INTO user_settings (id, workspace_id, user_id) VALUES ($1, $2, $3)`, []any{uuid.New(), ws, user}},
		} {
			if _, err := sqlDB.ExecContext(ctx, st.sql, st.args...); err != nil {
				t.Fatalf("%s: %v", st.sql, err)
			}
		}
		return ws, user
	}
	done := func(ws, user uuid.UUID) bool {
		var v bool
		if err := sqlDB.QueryRowContext(ctx, `SELECT onboarding_pending FROM user_settings WHERE workspace_id = $1 AND user_id = $2`, ws, user).Scan(&v); err != nil {
			t.Fatal(err)
		}
		return v
	}
	oldWS, oldUser := member()
	if err := db.Migrate(ctx, u); err != nil {
		t.Fatalf("migrate to head: %v", err)
	}
	if done(oldWS, oldUser) {
		t.Errorf("a row from before 00039 reads onboarding_pending true, want false")
	}
	if newWS, newUser := member(); done(newWS, newUser) {
		t.Errorf("a row inserted after 00039 without the column reads onboarding_pending true, want false (the default)")
	}
}
