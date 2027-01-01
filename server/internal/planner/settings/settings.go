// Package settings holds the user_settings entity: a member's calendar
// preferences (spec M3a §3.3). A row is created by the server together with the
// workspace; clients only update it.
package settings

import (
	"math"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"

	"todopia/server/internal/planner"
	"todopia/server/internal/planner/reminder"
)

// Bounds of the preferences, mirrored by the migration's CHECK constraints.
const (
	maxWeekStart       = 7    // ISO weekday, 1 Monday ... 7 Sunday; 0 follows the locale
	maxTimeFormat      = 2    // 0 (unset) and 1 = 24-hour, 2 = 12-hour
	maxCompletionSound = 3    // 1 = bubble, 2 = glass, 3 = off; 0 (unspecified) is refused
	maxCursorSize      = 4    // 1 = small, 2 = medium, 3 = big, 4 = off; 0 (unspecified) is refused
	maxSidebarCovers   = 2    // 1 = the photo, 2 = a thumbnail; 0 (unspecified) is refused
	maxLifePages       = 2    // 1 = on, 2 = off; 0 (unspecified) is never chosen, which reads as off
	maxMascotLighting  = 2    // 1 = classic, 2 = soft (the default); 0 (unspecified) is refused
	maxAppIcon         = 3    // 1 = plastic, 2 = realistic, 3 = standard; 0 (unspecified) is refused
	maxWeatherMode     = 3    // 1 = off (the default), 2 = day, 3 = day and hour; 0 (unspecified) is refused
	maxTemperatureUnit = 3    // 1 = auto (the default), 2 = Celsius, 3 = Fahrenheit; 0 (unspecified) is refused
	maxWeatherPlace    = 100  // characters (code points) of the weather place's display name
	nightStepMin       = 15   // the night's start and end are multiples of this, minutes of the day
	nightMaxMin        = 1425 // the last minute a night may start or end at (23:45)
	nightMinLenMin     = 60   // the hidden length is at least 1 hour ...
	nightMaxLenMin     = 1080 // ... and at most 18 hours, so at least 6 hours stay visible
	defaultNightStart  = 1380 // 23:00
	defaultNightEnd    = 420  // 07:00
	defaultDurationMin = 60
	minDurationMin     = 5
	maxDurationMin     = 1440
	durationStepMin    = 5
	maxMottoRunes      = 120 // characters (code points) of the motto
	maxPinnedGoals     = 3   // goals in the top bar (ADR 0090), mirrored by the web's PINNED_GOALS_MAX
	maxThemeLen        = 32  // characters of a theme id (a-z, 0-9, -); the server knows no catalog
)

// LifePagesOn is LifePages switched on (pb.LifePages_LIFE_PAGES_ON).
const LifePagesOn = 1

// Settings is one member's preferences in one workspace.
type Settings struct {
	ID, WorkspaceID, UserID uuid.UUID
	WeekStart, TimeFormat   uint8
	DefaultDurationMin      int32
	// Timezone is the IANA zone all-day reminders fire on; "" = unknown (M5c A5).
	Timezone string
	// DefaultTimed and DefaultAllDay are the reminders a task gets when it reaches
	// the calendar (M5c A3, A4), each a list of its kind as Task.Reminders.
	DefaultTimed, DefaultAllDay []reminder.Reminder
	TitleCase                   bool   // display task titles in Title Case (client-side, display only)
	HideCompleted               bool   // hide the completed tasks in the sidebar lists (client-side, display only)
	CompletionSound             uint8  // the sound a completion plays: 1 bubble, 2 glass, 3 off (client-side)
	HighlightWeekends           bool   // shade Saturday and Sunday in the calendar (client-side, display only)
	CelebrationsOff             bool   // no day-closed fanfare, no subtask rings (client-side, display only)
	DayProgressTodayOnly        bool   // day progress ring on today only, other days a closed check (client-side, display only)
	Motto                       string // one line always in view in the top bar; "" = none, ≤ maxMottoRunes
	MottoHidden                 bool   // the motto line hidden from the top bar, its text kept (client-side, display only)
	HideNotes                   bool   // the sidebar lists show no notes, nor their subtrees (client-side, display only)
	HideCompletedSubtasks       bool   // the sidebar hides closed subtasks under an open parent (client-side, display only)
	// Theme is the Single theme's id, "" = Match system; ThemeLight and ThemeDark are Match system's
	// picks, "" = Default Light / Default Dark (themes spec; client-side, display only).
	Theme, ThemeLight, ThemeDark string
	SidebarCovers                uint8   // how a list's or a task's cover shows in the sidebar: 1 the photo, 2 a thumbnail (client-side, display only)
	MascotOff                    bool    // the 3D theme mascot hidden, the plain logo shown (client-side, display only)
	MascotSoundsOff              bool    // the mascot plays silently (client-side)
	MascotLighting               uint8   // the mascot's lighting: 1 classic, 2 soft (client-side, display only)
	Weather                      uint8   // the calendar's weather: 1 off, 2 day, 3 day and hour (client-side, display only)
	WeatherPlace                 string  // the weather place's display name, one line; "" = no place chosen
	WeatherLat, WeatherLon       float64 // the place's coordinates, rounded to 2 decimals by the codec; 0, 0 with no place
	TemperatureUnit              uint8   // 1 follow the locale, 2 Celsius, 3 Fahrenheit (client-side, display only)
	OnboardingPending            bool    // the welcome tour is still to show (onboarding spec; client-side): true only for a new account
	DoneKeepsDate                bool    // completing a task keeps its date; false = it moves to the day of completion (client-side)
	DeleteNeedsMod               bool    // deleting a selected task takes mod+Delete, not the bare key (client-side keyboard preference)
	WeeklyReportOff              bool    // no weekly report e-mail (the e-mail's unsubscribe link sets it too)
	StrongerGrid                 bool    // the calendar's grid lines drawn clearly (client-side, display only)
	TabNavigationOff             bool    // Tab does not move the focus around the main screen (client-side keyboard preference)
	LifetimeOfferSeen            bool    // the Lifetime offer has shown itself once (client-side; only ever set)
	NavHidden                    bool    // the side menu with the pages beside the calendar hidden (ADR 0097; client-side, display only)
	Language                     string  // the interface's language ("ru", "pt-BR"), "" = the device's (ADR 0098; client-side)
	AssistantsMoney              bool    // AI assistants may see and change the Money page (ADR 0101; read by assistants/tools, which never write it)
	LifePages                    uint8   // the life pages beside the calendar: 0 never chosen (off), 1 on, 2 off (ADR 0111; client-side, display only)
	AssistantsJournal            bool    // AI assistants may see and write the Journal, its moods included (ADR 0101)
	CursorSize                   uint8   // how big a theme's own pointer shows: 1 small, 2 medium, 3 big, 4 off (client-side, display only)
	AppIcon                      uint8   // the app icon's style: 1 plastic, 2 realistic, 3 standard (client-side, display only)
	// The night the calendar folds into a strip (hide-the-night spec 2026-11-30; client-side, display only): minutes of
	// the day, the range wraps midnight when start > end.
	NightHidden                bool
	NightStartMin, NightEndMin int32
	// PinnedGoalIDs are the goals shown in the top bar, in their order (goals spec §4.5, ADR 0090), PinnedGoalID the first
	// of them, or a goal an older client pinned alone; nil = none. Two fields to the server, never derived from each other
	// (an UPDATE changes only what its mask names): the clients read the pair. Never looked up: a missing or trashed goal
	// reads as none on the clients.
	PinnedGoalID         *uuid.UUID
	PinnedGoalIDs        []uuid.UUID
	CreatedAt, UpdatedAt time.Time
}

// Defaults returns the settings row a new member starts with: follow the
// locale for the week start and the time format, one-hour tasks, the bubble
// completion sound, completed tasks hidden in the sidebar lists (UX polish 4:
// a new user sees only what is left to do; existing rows keep their value).
func Defaults(ws, user uuid.UUID, id uuid.UUID) Settings {
	return Settings{ID: id, WorkspaceID: ws, UserID: user, DefaultDurationMin: defaultDurationMin, HideCompleted: true, CompletionSound: 1, CursorSize: 2, SidebarCovers: 1, AppIcon: 1, MascotLighting: 2, Weather: 1, TemperatureUnit: 1, NightStartMin: defaultNightStart, NightEndMin: defaultNightEnd, OnboardingPending: true}
}

// Facts are the facts the caller supplies for Validate.
type Facts struct {
	Actor uuid.UUID // the user performing the mutation
}

// Validate checks s against the settings rules for op. Only UPDATE is allowed:
// the server creates the row and it lives and dies with its member, so
// CREATE, DELETE, RESTORE and PURGE are CodeInvalid. An UPDATE of a row that
// belongs to another user is CodeForbidden (the sharing seam; a v1 workspace
// has one member), decided before the values are looked at.
func Validate(s Settings, op planner.Op, f Facts) *planner.Error {
	if op != planner.OpUpdate {
		return planner.Reject(planner.CodeInvalid, "settings can only be updated")
	}
	if s.UserID != f.Actor {
		return planner.Reject(planner.CodeForbidden, "settings %s belong to another user", s.ID)
	}
	if s.WeekStart > maxWeekStart {
		return planner.Reject(planner.CodeInvalid, "week_start must be 0-%d", maxWeekStart)
	}
	if s.TimeFormat > maxTimeFormat {
		return planner.Reject(planner.CodeInvalid, "time_format must be 0-%d", maxTimeFormat)
	}
	if s.CompletionSound < 1 || s.CompletionSound > maxCompletionSound {
		return planner.Reject(planner.CodeInvalid, "completion_sound must be 1-%d", maxCompletionSound)
	}
	if s.CursorSize < 1 || s.CursorSize > maxCursorSize {
		return planner.Reject(planner.CodeInvalid, "cursor_size must be 1-%d", maxCursorSize)
	}
	if s.SidebarCovers < 1 || s.SidebarCovers > maxSidebarCovers {
		return planner.Reject(planner.CodeInvalid, "sidebar_covers must be 1-%d", maxSidebarCovers)
	}
	if s.AppIcon < 1 || s.AppIcon > maxAppIcon {
		return planner.Reject(planner.CodeInvalid, "app_icon must be 1-%d", maxAppIcon)
	}
	if s.MascotLighting < 1 || s.MascotLighting > maxMascotLighting {
		return planner.Reject(planner.CodeInvalid, "mascot_lighting must be 1-%d", maxMascotLighting)
	}
	if s.LifePages > maxLifePages {
		return planner.Reject(planner.CodeInvalid, "life_pages must be 0-%d", maxLifePages)
	}
	if s.Weather < 1 || s.Weather > maxWeatherMode {
		return planner.Reject(planner.CodeInvalid, "weather must be 1-%d", maxWeatherMode)
	}
	if s.TemperatureUnit < 1 || s.TemperatureUnit > maxTemperatureUnit {
		return planner.Reject(planner.CodeInvalid, "temperature_unit must be 1-%d", maxTemperatureUnit)
	}
	if e := validateNight(s.NightStartMin, s.NightEndMin); e != nil {
		return e
	}
	if e := validateWeatherPlace(s); e != nil {
		return e
	}
	if !validLanguage(s.Language) {
		return planner.Reject(planner.CodeInvalid, "language must be a language code such as ru or pt-BR, or empty")
	}
	if s.PinnedGoalID != nil && *s.PinnedGoalID == uuid.Nil {
		return planner.Reject(planner.CodeInvalid, "pinned_goal_id must be a goal id or empty")
	}
	if len(s.PinnedGoalIDs) > maxPinnedGoals {
		return planner.Reject(planner.CodeInvalid, "at most %d goals can be pinned", maxPinnedGoals)
	}
	for i, g := range s.PinnedGoalIDs {
		if g == uuid.Nil || slices.Contains(s.PinnedGoalIDs[:i], g) {
			return planner.Reject(planner.CodeInvalid, "pinned_goal_ids must be goal ids, each once")
		}
	}
	if strings.ContainsAny(s.Motto, "\r\n") {
		return planner.Reject(planner.CodeInvalid, "motto must be one line")
	}
	if utf8.RuneCountInString(s.Motto) > maxMottoRunes {
		return planner.Reject(planner.CodeInvalid, "motto must be at most %d characters", maxMottoRunes)
	}
	for _, f := range [...]struct{ name, v string }{{"theme", s.Theme}, {"theme_light", s.ThemeLight}, {"theme_dark", s.ThemeDark}} {
		if !validTheme(f.v) {
			return planner.Reject(planner.CodeInvalid, "%s must be at most %d characters of a-z, 0-9 and -", f.name, maxThemeLen)
		}
	}
	if d := s.DefaultDurationMin; d < minDurationMin || d > maxDurationMin || d%durationStepMin != 0 {
		return planner.Reject(planner.CodeInvalid, "default_duration_min must be %d-%d, a multiple of %d", minDurationMin, maxDurationMin, durationStepMin)
	}
	if !validZone(s.Timezone) {
		return planner.Reject(planner.CodeInvalid, "timezone %q is not an IANA zone", s.Timezone)
	}
	if e := validateDefaults("default_reminders_timed", s.DefaultTimed, reminder.Timed); e != nil {
		return e
	}
	return validateDefaults("default_reminders_all_day", s.DefaultAllDay, reminder.AllDay)
}

// validateWeatherPlace checks the weather place: one line of at most maxWeatherPlace characters, with finite
// coordinates inside the globe; no place means no coordinates.
func validateWeatherPlace(s Settings) *planner.Error {
	if planner.HasNUL(s.WeatherPlace) || strings.ContainsAny(s.WeatherPlace, "\r\n") {
		return planner.Reject(planner.CodeInvalid, "weather_place must be one line")
	}
	if utf8.RuneCountInString(s.WeatherPlace) > maxWeatherPlace {
		return planner.Reject(planner.CodeInvalid, "weather_place must be at most %d characters", maxWeatherPlace)
	}
	lat, lon := s.WeatherLat, s.WeatherLon
	if math.IsNaN(lat) || math.IsInf(lat, 0) || math.IsNaN(lon) || math.IsInf(lon, 0) {
		return planner.Reject(planner.CodeInvalid, "weather_lat and weather_lon must be finite")
	}
	if s.WeatherPlace == "" {
		if lat != 0 || lon != 0 {
			return planner.Reject(planner.CodeInvalid, "weather_lat and weather_lon need a weather_place")
		}
		return nil
	}
	if lat < -90 || lat > 90 || lon < -180 || lon > 180 {
		return planner.Reject(planner.CodeInvalid, "weather_lat must be -90..90 and weather_lon -180..180")
	}
	return nil
}

// validateNight checks the night's range (it applies whether or not the night is hidden, so a row is always valid):
// each end a multiple of 15 in 0-1425, start != end, a hidden length of 1-18 hours (the range may wrap midnight).
func validateNight(start, end int32) *planner.Error {
	for _, f := range [...]struct {
		name string
		v    int32
	}{{"night_start_min", start}, {"night_end_min", end}} {
		if f.v < 0 || f.v > nightMaxMin || f.v%nightStepMin != 0 {
			return planner.Reject(planner.CodeInvalid, "%s must be 0-%d, a multiple of %d", f.name, nightMaxMin, nightStepMin)
		}
	}
	if length := (end - start + 1440) % 1440; length < nightMinLenMin || length > nightMaxLenMin {
		return planner.Reject(planner.CodeInvalid, "the night must hide %d-%d minutes", nightMinLenMin, nightMaxLenMin)
	}
	return nil
}

// validTheme accepts "" or a theme id: 1-maxThemeLen characters of a-z, 0-9 and -.
// Any such id is valid: adding a theme to the client's catalog needs no server change.
func validTheme(id string) bool {
	if len(id) > maxThemeLen {
		return false
	}
	for _, c := range id {
		if (c < 'a' || c > 'z') && (c < '0' || c > '9') && c != '-' {
			return false
		}
	}
	return true
}

// language is a primary subtag, optionally with a script (Hans) or a region (BR, 419): at most 8 characters.
var language = regexp.MustCompile(`^[a-z]{2,3}(-([A-Za-z]{4}|[A-Za-z]{2}|[0-9]{3}))?$`)

// validLanguage accepts "" or a language code. Any such code is valid: adding a language to the client's list needs no
// server change.
func validLanguage(l string) bool { return l == "" || language.MatchString(l) }

// validZone accepts "" (unknown) or a zone planner.LoadZone knows: spelled as
// the web's grammar (never "Local") and known to time.LoadLocation.
func validZone(z string) bool {
	if z == "" {
		return true
	}
	_, ok := planner.LoadZone(z)
	return ok
}

// validateDefaults checks a default list: a valid reminder list, all of kind k.
func validateDefaults(field string, list []reminder.Reminder, k reminder.Kind) *planner.Error {
	if e := reminder.Validate(list); e != nil {
		return planner.Reject(planner.CodeInvalid, "%s: %s", field, e.Message)
	}
	if len(list) > 0 && list[0].Kind != k {
		return planner.Reject(planner.CodeInvalid, "%s: of the wrong kind", field)
	}
	return nil
}
