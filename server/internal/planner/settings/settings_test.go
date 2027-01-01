package settings_test

import (
	"math"
	"strings"
	"testing"
	_ "time/tzdata" // keep the zone tests independent of the host zoneinfo

	"github.com/google/uuid"

	"todopia/server/internal/planner"
	"todopia/server/internal/planner/reminder"
	"todopia/server/internal/planner/settings"
)

func TestDefaults(t *testing.T) {
	ws, user, id := uuid.New(), uuid.New(), uuid.New()
	s := settings.Defaults(ws, user, id)
	if s.ID != id || s.WorkspaceID != ws || s.UserID != user {
		t.Errorf("ids: %+v", s)
	}
	if s.WeekStart != 0 || s.TimeFormat != 0 || s.DefaultDurationMin != 60 || s.TitleCase || !s.HideCompleted || s.CompletionSound != 1 || s.HighlightWeekends || s.CelebrationsOff || s.DayProgressTodayOnly || s.Motto != "" || s.MottoHidden || s.HideNotes || s.HideCompletedSubtasks || s.CursorSize != 2 || s.SidebarCovers != 1 || s.AppIcon != 1 || s.MascotOff || s.MascotSoundsOff || s.MascotLighting != 2 || s.NightHidden || s.NightStartMin != 1380 || s.NightEndMin != 420 || s.Weather != 1 || s.TemperatureUnit != 1 || s.WeatherPlace != "" || s.WeatherLat != 0 || s.WeatherLon != 0 || s.NavHidden || s.Language != "" || s.AssistantsMoney || s.AssistantsJournal || s.LifePages != 0 {
		t.Errorf("values: %+v", s)
	}
	if e := settings.Validate(s, planner.OpUpdate, settings.Facts{Actor: user}); e != nil {
		t.Errorf("the defaults must be valid: %v", e)
	}
}

func TestValidateValues(t *testing.T) {
	user := uuid.New()
	base := settings.Defaults(uuid.New(), user, uuid.New())
	cases := []struct {
		name string
		mut  func(*settings.Settings)
		ok   bool
	}{
		{"week_start 0", func(s *settings.Settings) { s.WeekStart = 0 }, true},
		{"week_start 1", func(s *settings.Settings) { s.WeekStart = 1 }, true},
		{"week_start 7", func(s *settings.Settings) { s.WeekStart = 7 }, true},
		{"week_start 8", func(s *settings.Settings) { s.WeekStart = 8 }, false},
		{"time_format 1", func(s *settings.Settings) { s.TimeFormat = 1 }, true},
		{"time_format 2", func(s *settings.Settings) { s.TimeFormat = 2 }, true},
		{"time_format 3", func(s *settings.Settings) { s.TimeFormat = 3 }, false},
		{"duration 0", func(s *settings.Settings) { s.DefaultDurationMin = 0 }, false},
		{"duration 4", func(s *settings.Settings) { s.DefaultDurationMin = 4 }, false},
		{"duration 5", func(s *settings.Settings) { s.DefaultDurationMin = 5 }, true},
		{"duration 7", func(s *settings.Settings) { s.DefaultDurationMin = 7 }, false},
		{"duration 60", func(s *settings.Settings) { s.DefaultDurationMin = 60 }, true},
		{"duration 1440", func(s *settings.Settings) { s.DefaultDurationMin = 1440 }, true},
		{"duration 1445", func(s *settings.Settings) { s.DefaultDurationMin = 1445 }, false},
		{"title_case on", func(s *settings.Settings) { s.TitleCase = true }, true},
		{"hide_completed on", func(s *settings.Settings) { s.HideCompleted = true }, true},
		{"highlight_weekends on", func(s *settings.Settings) { s.HighlightWeekends = true }, true},
		{"celebrations_off on", func(s *settings.Settings) { s.CelebrationsOff = true }, true},
		{"day_progress_today_only on", func(s *settings.Settings) { s.DayProgressTodayOnly = true }, true},
		{"completion_sound 0", func(s *settings.Settings) { s.CompletionSound = 0 }, false},
		{"completion_sound 1", func(s *settings.Settings) { s.CompletionSound = 1 }, true},
		{"completion_sound 2", func(s *settings.Settings) { s.CompletionSound = 2 }, true},
		{"completion_sound 3", func(s *settings.Settings) { s.CompletionSound = 3 }, true},
		{"completion_sound 4", func(s *settings.Settings) { s.CompletionSound = 4 }, false},
		{"cursor_size 0", func(s *settings.Settings) { s.CursorSize = 0 }, false},
		{"cursor_size 1", func(s *settings.Settings) { s.CursorSize = 1 }, true},
		{"cursor_size 2", func(s *settings.Settings) { s.CursorSize = 2 }, true},
		{"cursor_size 3", func(s *settings.Settings) { s.CursorSize = 3 }, true},
		{"cursor_size 4", func(s *settings.Settings) { s.CursorSize = 4 }, true},
		{"cursor_size 5", func(s *settings.Settings) { s.CursorSize = 5 }, false},
		{"sidebar_covers 0", func(s *settings.Settings) { s.SidebarCovers = 0 }, false},
		{"sidebar_covers 1", func(s *settings.Settings) { s.SidebarCovers = 1 }, true},
		{"sidebar_covers 2", func(s *settings.Settings) { s.SidebarCovers = 2 }, true},
		{"sidebar_covers 3", func(s *settings.Settings) { s.SidebarCovers = 3 }, false},
		{"app_icon 0", func(s *settings.Settings) { s.AppIcon = 0 }, false},
		{"app_icon 1", func(s *settings.Settings) { s.AppIcon = 1 }, true},
		{"app_icon 3", func(s *settings.Settings) { s.AppIcon = 3 }, true},
		{"app_icon 4", func(s *settings.Settings) { s.AppIcon = 4 }, false},
		{"mascot_lighting 0", func(s *settings.Settings) { s.MascotLighting = 0 }, false},
		{"mascot_lighting 1", func(s *settings.Settings) { s.MascotLighting = 1 }, true},
		{"mascot_lighting 2", func(s *settings.Settings) { s.MascotLighting = 2 }, true},
		{"mascot_lighting 3", func(s *settings.Settings) { s.MascotLighting = 3 }, false},
		{"weather 0", func(s *settings.Settings) { s.Weather = 0 }, false},
		{"weather 1", func(s *settings.Settings) { s.Weather = 1 }, true},
		{"weather 3", func(s *settings.Settings) { s.Weather = 3 }, true},
		{"weather 4", func(s *settings.Settings) { s.Weather = 4 }, false},
		{"temperature_unit 0", func(s *settings.Settings) { s.TemperatureUnit = 0 }, false},
		{"temperature_unit 3", func(s *settings.Settings) { s.TemperatureUnit = 3 }, true},
		{"temperature_unit 4", func(s *settings.Settings) { s.TemperatureUnit = 4 }, false},
		{"weather_place 100 runes", func(s *settings.Settings) { s.WeatherPlace = strings.Repeat("é", 100) }, true},
		{"weather_place 101 runes", func(s *settings.Settings) { s.WeatherPlace = strings.Repeat("é", 101) }, false},
		{"weather_place newline", func(s *settings.Settings) { s.WeatherPlace = "Oslo\nNorway" }, false},
		{"weather place and coordinates", func(s *settings.Settings) { s.WeatherPlace, s.WeatherLat, s.WeatherLon = "Oslo, Norway", 59.91, 10.75 }, true},
		{"weather lat 91", func(s *settings.Settings) { s.WeatherPlace, s.WeatherLat = "X", 91 }, false},
		{"weather lat -91", func(s *settings.Settings) { s.WeatherPlace, s.WeatherLat = "X", -91 }, false},
		{"weather lon 181", func(s *settings.Settings) { s.WeatherPlace, s.WeatherLon = "X", 181 }, false},
		{"weather lat NaN", func(s *settings.Settings) { s.WeatherPlace, s.WeatherLat = "X", math.NaN() }, false},
		{"weather lon +Inf", func(s *settings.Settings) { s.WeatherPlace, s.WeatherLon = "X", math.Inf(1) }, false},
		{"weather lon -Inf", func(s *settings.Settings) { s.WeatherPlace, s.WeatherLon = "X", math.Inf(-1) }, false},
		{"no place with lat", func(s *settings.Settings) { s.WeatherLat = 1 }, false},
		{"no place with lon", func(s *settings.Settings) { s.WeatherLon = 1 }, false},
		{"duration negative", func(s *settings.Settings) { s.DefaultDurationMin = -5 }, false},
		{"motto empty", func(s *settings.Settings) { s.Motto = "" }, true},
		{"no pinned goal", func(s *settings.Settings) { s.PinnedGoalID, s.PinnedGoalIDs = nil, nil }, true},
		{"pinned goal, missing or not, is never looked up", func(s *settings.Settings) { g := uuid.New(); s.PinnedGoalID = &g }, true},
		{"pinned goal the nil uuid", func(s *settings.Settings) { s.PinnedGoalID = &uuid.Nil }, false},
		{"three pinned goals, missing or not, are never looked up", func(s *settings.Settings) { s.PinnedGoalIDs = []uuid.UUID{uuid.New(), uuid.New(), uuid.New()} }, true},
		{"four pinned goals", func(s *settings.Settings) {
			s.PinnedGoalIDs = []uuid.UUID{uuid.New(), uuid.New(), uuid.New(), uuid.New()}
		}, false},
		{"a goal pinned twice", func(s *settings.Settings) { g := uuid.New(); s.PinnedGoalIDs = []uuid.UUID{g, g} }, false},
		{"one of the pinned goals the nil uuid", func(s *settings.Settings) { s.PinnedGoalIDs = []uuid.UUID{uuid.Nil} }, false},
		{"motto_hidden on", func(s *settings.Settings) { s.MottoHidden = true }, true},
		{"hide_notes on", func(s *settings.Settings) { s.HideNotes = true }, true},
		{"motto 120 runes", func(s *settings.Settings) { s.Motto = strings.Repeat("é", 120) }, true},
		{"motto 120 emoji", func(s *settings.Settings) { s.Motto = strings.Repeat("🙂", 120) }, true},
		{"motto 121 runes", func(s *settings.Settings) { s.Motto = strings.Repeat("é", 121) }, false},
		{"motto newline", func(s *settings.Settings) { s.Motto = "a\nb" }, false},
		{"motto carriage return", func(s *settings.Settings) { s.Motto = "a\rb" }, false},
		{"nav_hidden on", func(s *settings.Settings) { s.NavHidden = true }, true},
		{"assistants_money on", func(s *settings.Settings) { s.AssistantsMoney = true }, true},
		{"life_pages on", func(s *settings.Settings) { s.LifePages = 1 }, true},
		{"life_pages off", func(s *settings.Settings) { s.LifePages = 2 }, true},
		{"life_pages 3", func(s *settings.Settings) { s.LifePages = 3 }, false},
		{"assistants_journal on", func(s *settings.Settings) { s.AssistantsJournal = true }, true},
		{"language of the device", func(s *settings.Settings) { s.Language = "" }, true},
		{"language ru", func(s *settings.Settings) { s.Language = "ru" }, true},
		{"language fil", func(s *settings.Settings) { s.Language = "fil" }, true},
		{"language with a region", func(s *settings.Settings) { s.Language = "pt-BR" }, true},
		{"language with a numeric region", func(s *settings.Settings) { s.Language = "es-419" }, true},
		{"language with a script", func(s *settings.Settings) { s.Language = "zh-Hans" }, true},
		{"language of one letter", func(s *settings.Settings) { s.Language = "r" }, false},
		{"language by its name", func(s *settings.Settings) { s.Language = "russian" }, false},
		{"language upper case", func(s *settings.Settings) { s.Language = "RU" }, false},
		{"language underscore", func(s *settings.Settings) { s.Language = "pt_BR" }, false},
		{"language with nothing after the hyphen", func(s *settings.Settings) { s.Language = "pt-" }, false},
		{"language with two subtags", func(s *settings.Settings) { s.Language = "zh-Hans-CN" }, false},
		{"language newline", func(s *settings.Settings) { s.Language = "ru\n" }, false},
		{"theme empty", func(s *settings.Settings) { s.Theme = "" }, true},
		{"theme paper", func(s *settings.Settings) { s.Theme = "paper" }, true},
		{"theme bullet-journal", func(s *settings.Settings) { s.Theme = "bullet-journal" }, true},
		{"theme a1", func(s *settings.Settings) { s.Theme = "a1" }, true},
		{"theme 32 chars", func(s *settings.Settings) { s.Theme = strings.Repeat("a", 32) }, true},
		{"theme 33 chars", func(s *settings.Settings) { s.Theme = strings.Repeat("a", 33) }, false},
		{"theme upper case", func(s *settings.Settings) { s.Theme = "Paper" }, false},
		{"theme space", func(s *settings.Settings) { s.Theme = "pa per" }, false},
		{"theme cyrillic", func(s *settings.Settings) { s.Theme = "пейпер" }, false},
		{"theme underscore", func(s *settings.Settings) { s.Theme = "paper_1" }, false},
		{"theme_light empty", func(s *settings.Settings) { s.ThemeLight = "" }, true},
		{"theme_light paper", func(s *settings.Settings) { s.ThemeLight = "paper" }, true},
		{"theme_light bullet-journal", func(s *settings.Settings) { s.ThemeLight = "bullet-journal" }, true},
		{"theme_light a1", func(s *settings.Settings) { s.ThemeLight = "a1" }, true},
		{"theme_light 32 chars", func(s *settings.Settings) { s.ThemeLight = strings.Repeat("a", 32) }, true},
		{"theme_light 33 chars", func(s *settings.Settings) { s.ThemeLight = strings.Repeat("a", 33) }, false},
		{"theme_light upper case", func(s *settings.Settings) { s.ThemeLight = "Paper" }, false},
		{"theme_light space", func(s *settings.Settings) { s.ThemeLight = "pa per" }, false},
		{"theme_light cyrillic", func(s *settings.Settings) { s.ThemeLight = "пейпер" }, false},
		{"theme_light underscore", func(s *settings.Settings) { s.ThemeLight = "paper_1" }, false},
		{"theme_dark empty", func(s *settings.Settings) { s.ThemeDark = "" }, true},
		{"theme_dark paper", func(s *settings.Settings) { s.ThemeDark = "paper" }, true},
		{"theme_dark bullet-journal", func(s *settings.Settings) { s.ThemeDark = "bullet-journal" }, true},
		{"theme_dark a1", func(s *settings.Settings) { s.ThemeDark = "a1" }, true},
		{"theme_dark 32 chars", func(s *settings.Settings) { s.ThemeDark = strings.Repeat("a", 32) }, true},
		{"theme_dark 33 chars", func(s *settings.Settings) { s.ThemeDark = strings.Repeat("a", 33) }, false},
		{"theme_dark upper case", func(s *settings.Settings) { s.ThemeDark = "Paper" }, false},
		{"theme_dark space", func(s *settings.Settings) { s.ThemeDark = "pa per" }, false},
		{"theme_dark cyrillic", func(s *settings.Settings) { s.ThemeDark = "пейпер" }, false},
		{"theme_dark underscore", func(s *settings.Settings) { s.ThemeDark = "paper_1" }, false},
	}
	for _, tc := range cases {
		s := base
		tc.mut(&s)
		e := settings.Validate(s, planner.OpUpdate, settings.Facts{Actor: user})
		switch {
		case tc.ok && e != nil:
			t.Errorf("%s: unexpected reject: %v", tc.name, e)
		case !tc.ok && (e == nil || e.Code != planner.CodeInvalid):
			t.Errorf("%s: got %v, want CodeInvalid", tc.name, e)
		}
	}
}

func TestValidateCompletionSoundMessage(t *testing.T) {
	user := uuid.New()
	s := settings.Defaults(uuid.New(), user, uuid.New())
	s.CompletionSound = 4
	e := settings.Validate(s, planner.OpUpdate, settings.Facts{Actor: user})
	if e == nil || e.Code != planner.CodeInvalid || e.Message != "completion_sound must be 1-3" {
		t.Fatalf("got %v, want CodeInvalid %q", e, "completion_sound must be 1-3")
	}
}

func TestValidateMottoMessages(t *testing.T) {
	user := uuid.New()
	for motto, want := range map[string]string{
		strings.Repeat("é", 121): "motto must be at most 120 characters",
		"a\nb":                   "motto must be one line",
	} {
		s := settings.Defaults(uuid.New(), user, uuid.New())
		s.Motto = motto
		e := settings.Validate(s, planner.OpUpdate, settings.Facts{Actor: user})
		if e == nil || e.Code != planner.CodeInvalid || e.Message != want {
			t.Errorf("%q: got %v, want CodeInvalid %q", motto, e, want)
		}
	}
}

func TestValidateThemeMessages(t *testing.T) {
	user := uuid.New()
	for field, set := range map[string]func(*settings.Settings, string){
		"theme":       func(s *settings.Settings, v string) { s.Theme = v },
		"theme_light": func(s *settings.Settings, v string) { s.ThemeLight = v },
		"theme_dark":  func(s *settings.Settings, v string) { s.ThemeDark = v },
	} {
		s := settings.Defaults(uuid.New(), user, uuid.New())
		set(&s, "Paper")
		e := settings.Validate(s, planner.OpUpdate, settings.Facts{Actor: user})
		want := field + " must be at most 32 characters of a-z, 0-9 and -"
		if e == nil || e.Code != planner.CodeInvalid || e.Message != want {
			t.Errorf("%s: got %v, want CodeInvalid %q", field, e, want)
		}
	}
}

func TestValidateOps(t *testing.T) {
	user := uuid.New()
	s := settings.Defaults(uuid.New(), user, uuid.New())
	f := settings.Facts{Actor: user}
	for name, op := range map[string]planner.Op{
		"create": planner.OpCreate, "delete": planner.OpDelete, "restore": planner.OpRestore, "purge": planner.OpPurge,
	} {
		if e := settings.Validate(s, op, f); e == nil || e.Code != planner.CodeInvalid {
			t.Errorf("%s: got %v, want CodeInvalid", name, e)
		}
	}
	if e := settings.Validate(s, planner.OpUpdate, f); e != nil {
		t.Errorf("update by the owner: %v", e)
	}
}

func TestValidateOwnership(t *testing.T) {
	s := settings.Defaults(uuid.New(), uuid.New(), uuid.New())
	e := settings.Validate(s, planner.OpUpdate, settings.Facts{Actor: uuid.New()})
	if e == nil || e.Code != planner.CodeForbidden {
		t.Fatalf("foreign actor: got %v, want CodeForbidden", e)
	}
	// Ownership is decided before the values: a foreign actor learns nothing about them.
	s.DefaultDurationMin = 7
	if e := settings.Validate(s, planner.OpUpdate, settings.Facts{Actor: uuid.New()}); e == nil || e.Code != planner.CodeForbidden {
		t.Fatalf("foreign actor, bad value: got %v, want CodeForbidden", e)
	}
}

// The reminder clock and the default reminders (M5c A4, A5).
func TestValidateReminderSettings(t *testing.T) {
	user := uuid.New()
	base := settings.Defaults(uuid.New(), user, uuid.New())
	b := func(min int) reminder.Reminder { return reminder.Reminder{Kind: reminder.Timed, BeforeMin: min} }
	dm := func(days, minute int) reminder.Reminder {
		return reminder.Reminder{Kind: reminder.AllDay, DaysBefore: days, Minute: minute}
	}
	cases := []struct {
		name string
		mut  func(*settings.Settings)
		ok   bool
	}{
		{"zone empty", func(s *settings.Settings) { s.Timezone = "" }, true},
		{"zone Europe/Berlin", func(s *settings.Settings) { s.Timezone = "Europe/Berlin" }, true},
		{"zone UTC", func(s *settings.Settings) { s.Timezone = "UTC" }, true},
		{"zone Local", func(s *settings.Settings) { s.Timezone = "Local" }, false},
		{"zone Mars/Olympus", func(s *settings.Settings) { s.Timezone = "Mars/Olympus" }, false},
		{"zone with NUL", func(s *settings.Settings) { s.Timezone = "Europe/Berlin\x00" }, false},
		{"zone Europe/./Berlin", func(s *settings.Settings) { s.Timezone = "Europe/./Berlin" }, false},
		{"zone Europe//Berlin", func(s *settings.Settings) { s.Timezone = "Europe//Berlin" }, false},
		{"zone ./Europe/Berlin", func(s *settings.Settings) { s.Timezone = "./Europe/Berlin" }, false},
		{"timed defaults", func(s *settings.Settings) { s.DefaultTimed = []reminder.Reminder{b(30), b(15)} }, true},
		{"all-day defaults", func(s *settings.Settings) { s.DefaultAllDay = []reminder.Reminder{dm(1, 540), dm(0, 540)} }, true},
		{"timed default of the wrong kind", func(s *settings.Settings) { s.DefaultTimed = []reminder.Reminder{dm(0, 540)} }, false},
		{"all-day default of the wrong kind", func(s *settings.Settings) { s.DefaultAllDay = []reminder.Reminder{b(15)} }, false},
		{"six defaults", func(s *settings.Settings) {
			s.DefaultTimed = []reminder.Reminder{b(2880), b(1440), b(60), b(30), b(15), b(0)}
		}, false},
		{"unsorted defaults", func(s *settings.Settings) { s.DefaultTimed = []reminder.Reminder{b(15), b(30)} }, false},
	}
	for _, tc := range cases {
		s := base
		tc.mut(&s)
		e := settings.Validate(s, planner.OpUpdate, settings.Facts{Actor: user})
		switch {
		case tc.ok && e != nil:
			t.Errorf("%s: unexpected reject: %v", tc.name, e)
		case !tc.ok && (e == nil || e.Code != planner.CodeInvalid):
			t.Errorf("%s: got %v, want CodeInvalid", tc.name, e)
		}
	}
}

// TestValidateNight: the night hours (hide-the-night spec §4) are two minutes of the day, each 0-1425 and a multiple
// of 15, never equal, hiding between 1 and 18 hours (at least 6 visible).
func TestValidateNight(t *testing.T) {
	user := uuid.New()
	cases := []struct {
		name       string
		start, end int32
		ok         bool
	}{
		{"default 23:00-07:00", 1380, 420, true},
		{"01:00-07:00", 60, 420, true},
		{"00:00-18:00 (the longest)", 0, 1080, true},
		{"23:45-00:45 (wraps, one hour)", 1425, 45, true},
		{"equal", 420, 420, false},
		{"59 minutes", 0, 45, false},
		{"45 minutes", 0, 30, false},
		{"18 h 15 min", 0, 1095, false},
		{"23 hours", 0, 1380, false},
		{"not a multiple of 15 (start)", 1, 420, false},
		{"not a multiple of 15 (end)", 60, 421, false},
		{"start out of range", 1440, 420, false},
		{"end out of range", 60, 1440, false},
		{"negative start", -15, 420, false},
		{"negative end", 60, -15, false},
	}
	for _, c := range cases {
		s := settings.Defaults(uuid.New(), user, uuid.New())
		s.NightStartMin, s.NightEndMin = c.start, c.end
		e := settings.Validate(s, planner.OpUpdate, settings.Facts{Actor: user})
		if (e == nil) != c.ok {
			t.Errorf("%s: got %v, want ok=%v", c.name, e, c.ok)
		}
		if e != nil && e.Code != planner.CodeInvalid {
			t.Errorf("%s: code %v", c.name, e.Code)
		}
	}
	// The preference being off does not excuse a bad range: the row is always valid.
	s := settings.Defaults(uuid.New(), user, uuid.New())
	s.NightHidden, s.NightStartMin, s.NightEndMin = false, 420, 420
	if e := settings.Validate(s, planner.OpUpdate, settings.Facts{Actor: user}); e == nil {
		t.Error("an off night with start == end was accepted")
	}
}
