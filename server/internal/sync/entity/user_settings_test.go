package entity_test

import (
	"context"
	"math"
	"reflect"
	"testing"
	"time"

	"github.com/google/uuid"
	"google.golang.org/protobuf/proto"

	"todopia/server/internal/planner"
	"todopia/server/internal/planner/reminder"
	"todopia/server/internal/planner/settings"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/entity"
)

func TestActorContext(t *testing.T) {
	if _, ok := entity.ActorFrom(context.Background()); ok {
		t.Fatal("a bare context has no actor")
	}
	u := uuid.New()
	got, ok := entity.ActorFrom(entity.WithActor(context.Background(), u))
	if !ok || got != u {
		t.Fatalf("ActorFrom = %v %v, want %v", got, ok, u)
	}
}

func TestUserSettingsMergeMask(t *testing.T) {
	c := entity.UserSettingsCodec{}
	ws, user, id := uuid.New(), uuid.New(), uuid.New()
	patch := &pb.UserSettings{
		Id: uuid.NewString(), WorkspaceId: uuid.NewString(), UserId: uuid.NewString(),
		WeekStart: 1, TimeFormat: pb.TimeFormat_TIME_FORMAT_H12, DefaultDurationMin: 30, TitleCase: true, HideCompleted: true,
		CompletionSound: pb.CompletionSound_COMPLETION_SOUND_GLASS, HighlightWeekends: true, CelebrationsOff: true, DayProgressTodayOnly: true, Motto: "not to win, but not to lose", MottoHidden: true, HideNotes: true, HideCompletedSubtasks: true,
		Theme: "dark", ThemeLight: "paper", ThemeDark: "midnight", CursorSize: pb.CursorSize_CURSOR_SIZE_BIG, SidebarCovers: pb.SidebarCovers_SIDEBAR_COVERS_THUMBNAIL, AppIcon: pb.AppIcon_APP_ICON_STANDARD,
		MascotOff: true, MascotSoundsOff: true, MascotLighting: pb.MascotLighting_MASCOT_LIGHTING_SOFT,
		NightHidden: true, NightStartMin: 60, NightEndMin: 435,
		Weather: pb.WeatherMode_WEATHER_MODE_DAY_AND_HOUR, WeatherPlace: "Oslo, Norway", WeatherLat: 59.91347, WeatherLon: 10.75224, OnboardingPending: true, TemperatureUnit: pb.TemperatureUnit_TEMPERATURE_UNIT_FAHRENHEIT,
		DoneKeepsDate: true, DeleteNeedsMod: true, WeeklyReportOff: true, StrongerGrid: true, TabNavigationOff: true, LifetimeOfferSeen: true, NavHidden: true, Language: "ru", AssistantsMoney: true, AssistantsJournal: true, LifePages: pb.LifePages_LIFE_PAGES_ON,
	}
	cur := entity.UserSettingsRow{Settings: settings.Settings{
		ID: id, WorkspaceID: ws, UserID: user, WeekStart: 7, TimeFormat: 1, DefaultDurationMin: 90, CreatedAt: time.Unix(5, 0).UTC(),
	}}

	patch.Timezone = "Europe/Berlin"
	pinned := uuid.New()
	patch.PinnedGoalId = pinned.String()
	more := []uuid.UUID{uuid.New(), pinned}
	patch.PinnedGoalIds = []string{more[0].String(), pinned.String()}
	patch.DefaultRemindersTimed = []*pb.Reminder{pbBefore(15)}
	patch.DefaultRemindersAllDay = []*pb.Reminder{pbDay(1, 540), pbDay(0, 540)}
	for _, path := range []string{"week_start", "time_format", "default_duration_min", "title_case", "hide_completed", "completion_sound", "highlight_weekends", "celebrations_off", "day_progress_today_only", "motto", "motto_hidden", "hide_notes", "hide_completed_subtasks", "theme", "theme_light", "theme_dark", "cursor_size", "sidebar_covers", "app_icon", "mascot_off", "mascot_sounds_off", "mascot_lighting", "night_hidden", "night_start_min", "night_end_min", "weather", "weather_place", "weather_lat", "weather_lon", "temperature_unit", "onboarding_pending", "done_keeps_date", "delete_needs_mod", "weekly_report_off", "stronger_grid", "tab_navigation_off", "lifetime_offer_seen", "nav_hidden", "language", "assistants_money", "assistants_journal", "life_pages", "timezone", "default_reminders_timed", "default_reminders_all_day", "pinned_goal_id", "pinned_goal_ids"} {
		got, err := c.Merge(cur, patch, []string{path}, ws, id)
		if err != nil {
			t.Fatalf("%s: %v", path, err)
		}
		want := cur.Settings
		switch path {
		case "week_start":
			want.WeekStart = 1
		case "time_format":
			want.TimeFormat = 2
		case "default_duration_min":
			want.DefaultDurationMin = 30
		case "timezone":
			want.Timezone = "Europe/Berlin"
		case "default_reminders_timed":
			want.DefaultTimed = []reminder.Reminder{{Kind: reminder.Timed, BeforeMin: 15}}
		case "default_reminders_all_day":
			want.DefaultAllDay = []reminder.Reminder{{Kind: reminder.AllDay, DaysBefore: 1, Minute: 540}, {Kind: reminder.AllDay, Minute: 540}}
		case "title_case":
			want.TitleCase = true
		case "hide_completed":
			want.HideCompleted = true
		case "completion_sound":
			want.CompletionSound = 2
		case "highlight_weekends":
			want.HighlightWeekends = true
		case "celebrations_off":
			want.CelebrationsOff = true
		case "day_progress_today_only":
			want.DayProgressTodayOnly = true
		case "motto":
			want.Motto = "not to win, but not to lose"
		case "motto_hidden":
			want.MottoHidden = true
		case "hide_notes":
			want.HideNotes = true
		case "hide_completed_subtasks":
			want.HideCompletedSubtasks = true
		case "done_keeps_date":
			want.DoneKeepsDate = true
		case "delete_needs_mod":
			want.DeleteNeedsMod = true
		case "weekly_report_off":
			want.WeeklyReportOff = true
		case "stronger_grid":
			want.StrongerGrid = true
		case "tab_navigation_off":
			want.TabNavigationOff = true
		case "lifetime_offer_seen":
			want.LifetimeOfferSeen = true
		case "nav_hidden":
			want.NavHidden = true
		case "language":
			want.Language = "ru"
		case "assistants_money":
			want.AssistantsMoney = true
		case "assistants_journal":
			want.AssistantsJournal = true
		case "life_pages":
			want.LifePages = 1
		case "theme":
			want.Theme = "dark"
		case "theme_light":
			want.ThemeLight = "paper"
		case "theme_dark":
			want.ThemeDark = "midnight"
		case "cursor_size":
			want.CursorSize = 3
		case "sidebar_covers":
			want.SidebarCovers = 2
		case "app_icon":
			want.AppIcon = 3
		case "mascot_off":
			want.MascotOff = true
		case "mascot_sounds_off":
			want.MascotSoundsOff = true
		case "mascot_lighting":
			want.MascotLighting = 2
		case "night_hidden":
			want.NightHidden = true
		case "night_start_min":
			want.NightStartMin = 60
		case "night_end_min":
			want.NightEndMin = 435
		case "weather":
			want.Weather = 3
		case "weather_place":
			want.WeatherPlace = "Oslo, Norway"
		case "weather_lat":
			want.WeatherLat = 59.91 // rounded to 2 decimals
		case "weather_lon":
			want.WeatherLon = 10.75
		case "temperature_unit":
			want.TemperatureUnit = 3
		case "onboarding_pending":
			want.OnboardingPending = true
		case "pinned_goal_id":
			want.PinnedGoalID = &pinned
		case "pinned_goal_ids":
			want.PinnedGoalIDs = more
		}
		if g := got.(entity.UserSettingsRow).Settings; !reflect.DeepEqual(g, want) {
			t.Fatalf("%s: got %+v want %+v", path, g, want)
		}
	}
	if cur.WeekStart != 7 {
		t.Fatal("Merge mutated cur")
	}

	for _, p := range []string{"id", "workspace_id", "user_id", "created_at", "updated_at", "deleted_at", "trash_batch_id", "font"} {
		_, err := c.Merge(cur, patch, []string{p}, ws, id)
		wantInvalid(t, err, p)
	}
	_, err := c.Merge(cur, &pb.Tag{}, []string{"week_start"}, ws, id)
	wantInvalid(t, err, "")

	// A value outside the narrow domain types is rejected, never wrapped into range
	// (256 would become week_start 0).
	for _, bad := range []struct {
		path string
		p    *pb.UserSettings
	}{
		{"week_start", &pb.UserSettings{WeekStart: 256}},
		{"time_format", &pb.UserSettings{TimeFormat: pb.TimeFormat(-1)}},
		{"time_format", &pb.UserSettings{TimeFormat: pb.TimeFormat(257)}},
		{"default_duration_min", &pb.UserSettings{DefaultDurationMin: 1 << 31}},
		{"default_reminders_timed", &pb.UserSettings{DefaultRemindersTimed: []*pb.Reminder{{}}}},
		{"default_reminders_all_day", &pb.UserSettings{DefaultRemindersAllDay: []*pb.Reminder{pbDay(0, 540), {}}}},
		{"completion_sound", &pb.UserSettings{CompletionSound: pb.CompletionSound(300)}},
		{"completion_sound", &pb.UserSettings{CompletionSound: pb.CompletionSound(-1)}},
		{"pinned_goal_id", &pb.UserSettings{PinnedGoalId: "x"}},
		{"pinned_goal_ids", &pb.UserSettings{PinnedGoalIds: []string{"x"}}},
	} {
		_, err := c.Merge(cur, bad.p, []string{bad.path}, ws, id)
		wantInvalid(t, err, bad.path)
	}
}

func TestUserSettingsNeverTrashed(t *testing.T) {
	c := entity.UserSettingsCodec{}
	row := entity.UserSettingsRow{Settings: settings.Defaults(uuid.New(), uuid.New(), uuid.New())}
	at := time.Unix(9, 0).UTC()
	batch := uuid.New()
	_, err := c.SetTrash(row, &at, &batch, at)
	wantInvalid(t, err, "")
	_, perr, err := c.Restore(context.Background(), nil, row.WorkspaceID, row.Settings.ID, batch, at)
	if err != nil || perr == nil {
		t.Fatalf("Restore: %v %v, want a reject", perr, err)
	}
}

func TestUserSettingsPBRoundTrip(t *testing.T) {
	at := time.Date(2026, 11, 14, 10, 0, 0, 123000, time.UTC)
	s := settings.Settings{
		ID: uuid.New(), WorkspaceID: uuid.New(), UserID: uuid.New(),
		WeekStart: 7, TimeFormat: 2, DefaultDurationMin: 1440, TitleCase: true, HideCompleted: true, CompletionSound: 2, HighlightWeekends: true, CelebrationsOff: true, DayProgressTodayOnly: true, Motto: "not to win, but not to lose", MottoHidden: true, HideNotes: true, HideCompletedSubtasks: true, Theme: "dark", ThemeLight: "paper", ThemeDark: "midnight", CursorSize: 1, SidebarCovers: 2, AppIcon: 2, MascotOff: true, MascotSoundsOff: true, MascotLighting: 2, NightHidden: true, NightStartMin: 75, NightEndMin: 1005, Weather: 3, WeatherPlace: "Oslo, Norway", WeatherLat: 59.91, WeatherLon: 10.75, TemperatureUnit: 3, OnboardingPending: true, DoneKeepsDate: true, DeleteNeedsMod: true, WeeklyReportOff: true, CreatedAt: at, UpdatedAt: at.Add(time.Second),
		Timezone: "America/New_York", DefaultTimed: []reminder.Reminder{{Kind: reminder.Timed, BeforeMin: 60}},
		DefaultAllDay: []reminder.Reminder{{Kind: reminder.AllDay, Minute: 540}},
	}
	pinned := uuid.New()
	s.PinnedGoalID, s.PinnedGoalIDs = &pinned, []uuid.UUID{pinned, uuid.New()}
	s.StrongerGrid = true
	s.TabNavigationOff = true
	s.LifetimeOfferSeen = true
	s.NavHidden, s.Language = true, "pt-BR"
	s.AssistantsMoney, s.AssistantsJournal, s.LifePages = true, true, 2
	back, err := entity.FromPBUserSettings(entity.ToPBUserSettings(s))
	if err != nil || !reflect.DeepEqual(back, s) {
		t.Fatalf("round trip: %+v %v", back, err)
	}
	if _, err := entity.FromPBUserSettings(&pb.UserSettings{Id: "x"}); err == nil {
		t.Fatal("malformed id accepted")
	}
	if _, err := entity.FromPBUserSettings(&pb.UserSettings{WeekStart: 300}); err == nil {
		t.Fatal("week_start 300 accepted")
	}
	if _, err := entity.FromPBUserSettings(&pb.UserSettings{DefaultRemindersTimed: []*pb.Reminder{{}}}); err == nil {
		t.Fatal("an arm-less default reminder accepted")
	}
	if _, err := entity.FromPBUserSettings(&pb.UserSettings{CompletionSound: 300}); err == nil {
		t.Fatal("completion_sound 300 accepted")
	}

	enc, err := entity.UserSettingsCodec{}.Encode(entity.UserSettingsRow{Settings: s})
	if err != nil {
		t.Fatal(err)
	}
	var m pb.UserSettings
	if err := proto.Unmarshal(enc, &m); err != nil || !proto.Equal(&m, entity.ToPBUserSettings(s)) {
		t.Fatalf("encode: %v %v", &m, err)
	}
}

// The weather place's coordinates are rounded to 2 decimals by Merge (Validate never mutates); an UNSPECIFIED mode or
// unit is refused by Validate.
func TestUserSettingsWeather(t *testing.T) {
	c := entity.UserSettingsCodec{}
	ws, user, id := uuid.New(), uuid.New(), uuid.New()
	cur := entity.UserSettingsRow{Settings: settings.Defaults(ws, user, id)}
	patch := &pb.UserSettings{WeatherPlace: "Oslo, Norway", WeatherLat: 59.91347, WeatherLon: -10.75524}
	got, err := c.Merge(cur, patch, []string{"weather_place", "weather_lat", "weather_lon"}, ws, id)
	if err != nil {
		t.Fatal(err)
	}
	if s := got.(entity.UserSettingsRow).Settings; s.WeatherPlace != "Oslo, Norway" || s.WeatherLat != 59.91 || s.WeatherLon != -10.76 {
		t.Fatalf("place: %q %v %v, want Oslo, Norway 59.91 -10.76", s.WeatherPlace, s.WeatherLat, s.WeatherLon)
	}
	ctx := entity.WithActor(context.Background(), user)
	for _, path := range []string{"weather", "temperature_unit"} {
		m, err := c.Merge(cur, &pb.UserSettings{}, []string{path}, ws, id)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := c.Validate(ctx, nil, ws, cur, m, planner.OpUpdate, time.Unix(9, 0)); err == nil {
			t.Fatalf("%s UNSPECIFIED accepted", path)
		}
	}
	// A non-finite coordinate survives Merge unrounded and is refused by Validate.
	m, err := c.Merge(cur, &pb.UserSettings{WeatherPlace: "X", WeatherLat: math.NaN()}, []string{"weather_place", "weather_lat"}, ws, id)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := c.Validate(ctx, nil, ws, cur, m, planner.OpUpdate, time.Unix(9, 0)); err == nil {
		t.Fatal("NaN latitude accepted")
	}
}
