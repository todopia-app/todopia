//go:build integration

package sync_test

import (
	"slices"

	"google.golang.org/protobuf/proto"
	"pgregory.net/rapid"

	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

// user_settings in the convergence test (spec M3a §3.5): the row is created by the
// server and clients only UPDATE it, so the generator is a single UPDATE shape; the
// effect oracle's masked/unmasked checks and the final row comparison are generic.
// M5c adds the reminder clock and the two default lists (A4, A5).

var settingsFields = []string{"week_start", "time_format", "default_duration_min", "title_case", "hide_completed", "completion_sound", "highlight_weekends", "celebrations_off", "day_progress_today_only", "motto", "motto_hidden", "hide_notes", "hide_completed_subtasks", "theme", "theme_light", "theme_dark", "cursor_size", "sidebar_covers", "app_icon", "mascot_off", "mascot_sounds_off", "mascot_lighting", "night_hidden", "night_start_min", "night_end_min", "weather", "weather_place", "weather_lat", "weather_lon", "temperature_unit", "onboarding_pending", "timezone", "default_reminders_timed", "default_reminders_all_day", "pinned_goal_id", "pinned_goal_ids", "lifetime_offer_seen", "nav_hidden", "language", "assistants_money", "assistants_journal", "life_pages"}

// Coverage events of the settings family (see TestConvergence's floors).
const (
	hitSettingsSameField  = "settings: one field edited by two devices"
	hitSettingsOtherField = "settings: different fields edited by two devices"
)

// settingsID returns the id of the settings row the client holds ("" before its bootstrap).
func settingsID(rows map[string]proto.Message) string {
	for id, row := range rows {
		if _, ok := row.(*pb.UserSettings); ok {
			return id
		}
	}
	return ""
}

// updateSettings draws a non-empty subset of the preferences with valid values.
func (w *world) updateSettings(rt *rapid.T, c *simClient, rows map[string]proto.Message) {
	id := settingsID(rows)
	if id == "" {
		return
	}
	s := &pb.UserSettings{}
	var paths []string
	if rapid.Bool().Draw(rt, "sweek") {
		s.WeekStart = uint32(rapid.IntRange(0, 7).Draw(rt, "week_start"))
		paths = append(paths, "week_start")
	}
	if rapid.Bool().Draw(rt, "sformat") {
		s.TimeFormat = pb.TimeFormat(rapid.IntRange(0, 2).Draw(rt, "time_format"))
		paths = append(paths, "time_format")
	}
	if rapid.Bool().Draw(rt, "szone") {
		s.Timezone = rapid.SampledFrom([]string{"", "Europe/Berlin", "America/New_York"}).Draw(rt, "timezone")
		paths = append(paths, "timezone")
	}
	if rapid.Bool().Draw(rt, "stimed") {
		s.DefaultRemindersTimed = drawReminders(rt, pb.ScheduleKind_SCHEDULE_KIND_TIMED, 0)
		paths = append(paths, "default_reminders_timed")
	}
	if rapid.Bool().Draw(rt, "sallday") {
		s.DefaultRemindersAllDay = drawReminders(rt, pb.ScheduleKind_SCHEDULE_KIND_ALL_DAY, 0)
		paths = append(paths, "default_reminders_all_day")
	}
	if rapid.Bool().Draw(rt, "sduration") || len(paths) == 0 {
		s.DefaultDurationMin = uint32(rapid.IntRange(1, 288).Draw(rt, "duration_5min")) * 5
		paths = append(paths, "default_duration_min")
	}
	if rapid.Bool().Draw(rt, "stitlecase") {
		s.TitleCase = rapid.Bool().Draw(rt, "title_case")
		paths = append(paths, "title_case")
	}
	if rapid.Bool().Draw(rt, "shidecompleted") {
		s.HideCompleted = rapid.Bool().Draw(rt, "hide_completed")
		paths = append(paths, "hide_completed")
	}
	if rapid.Bool().Draw(rt, "shighlightweekends") {
		s.HighlightWeekends = rapid.Bool().Draw(rt, "highlight_weekends")
		paths = append(paths, "highlight_weekends")
	}
	if rapid.Bool().Draw(rt, "scelebrationsoff") {
		s.CelebrationsOff = rapid.Bool().Draw(rt, "celebrations_off")
		paths = append(paths, "celebrations_off")
	}
	if rapid.Bool().Draw(rt, "sdayprogresstodayonly") {
		s.DayProgressTodayOnly = rapid.Bool().Draw(rt, "day_progress_today_only")
		paths = append(paths, "day_progress_today_only")
	}
	if rapid.Bool().Draw(rt, "smotto") {
		s.Motto = rapid.SampledFrom([]string{"", "keep going", "not to win, but not to lose", "🙂 день за днём"}).Draw(rt, "motto")
		paths = append(paths, "motto")
	}
	if rapid.Bool().Draw(rt, "smottohidden") {
		s.MottoHidden = rapid.Bool().Draw(rt, "motto_hidden")
		paths = append(paths, "motto_hidden")
	}
	if rapid.Bool().Draw(rt, "shidenotes") {
		s.HideNotes = rapid.Bool().Draw(rt, "hide_notes")
		paths = append(paths, "hide_notes")
	}
	if rapid.Bool().Draw(rt, "shidecompletedsubtasks") {
		s.HideCompletedSubtasks = rapid.Bool().Draw(rt, "hide_completed_subtasks")
		paths = append(paths, "hide_completed_subtasks")
	}
	if rapid.Bool().Draw(rt, "stheme") {
		s.Theme = rapid.SampledFrom([]string{"", "light", "dark", "paper"}).Draw(rt, "theme")
		paths = append(paths, "theme")
	}
	if rapid.Bool().Draw(rt, "sthemelight") {
		s.ThemeLight = rapid.SampledFrom([]string{"", "light", "paper"}).Draw(rt, "theme_light")
		paths = append(paths, "theme_light")
	}
	if rapid.Bool().Draw(rt, "sthemedark") {
		s.ThemeDark = rapid.SampledFrom([]string{"", "dark", "midnight"}).Draw(rt, "theme_dark")
		paths = append(paths, "theme_dark")
	}
	if rapid.Bool().Draw(rt, "scursorsize") {
		s.CursorSize = pb.CursorSize(rapid.IntRange(1, 3).Draw(rt, "cursor_size"))
		paths = append(paths, "cursor_size")
	}
	if rapid.Bool().Draw(rt, "ssidebarcovers") {
		s.SidebarCovers = pb.SidebarCovers(rapid.IntRange(1, 2).Draw(rt, "sidebar_covers"))
		paths = append(paths, "sidebar_covers")
	}
	if rapid.Bool().Draw(rt, "sappicon") {
		s.AppIcon = pb.AppIcon(rapid.IntRange(1, 3).Draw(rt, "app_icon"))
		paths = append(paths, "app_icon")
	}
	if rapid.Bool().Draw(rt, "smascotoff") {
		s.MascotOff = rapid.Bool().Draw(rt, "mascot_off")
		paths = append(paths, "mascot_off")
	}
	if rapid.Bool().Draw(rt, "smascotsoundsoff") {
		s.MascotSoundsOff = rapid.Bool().Draw(rt, "mascot_sounds_off")
		paths = append(paths, "mascot_sounds_off")
	}
	if rapid.Bool().Draw(rt, "smascotlighting") {
		s.MascotLighting = pb.MascotLighting(rapid.IntRange(1, 2).Draw(rt, "mascot_lighting"))
		paths = append(paths, "mascot_lighting")
	}
	if rapid.Bool().Draw(rt, "snighthidden") {
		s.NightHidden = rapid.Bool().Draw(rt, "night_hidden")
		paths = append(paths, "night_hidden")
	}
	if rapid.Bool().Draw(rt, "snightrange") {
		// The range rule is per pair (the length is 1-18 h), so the pair goes together and is valid by construction.
		start := rapid.IntRange(0, 95).Draw(rt, "night_start_15min")
		length := rapid.IntRange(4, 72).Draw(rt, "night_length_15min")
		s.NightStartMin, s.NightEndMin = int32(start*15), int32((start+length)%96*15)
		paths = append(paths, "night_start_min", "night_end_min")
	}
	if rapid.Bool().Draw(rt, "sweather") {
		s.Weather = pb.WeatherMode(rapid.IntRange(1, 3).Draw(rt, "weather"))
		paths = append(paths, "weather")
	}
	if rapid.Bool().Draw(rt, "sweatherplace") {
		// The place, its latitude and its longitude always travel together: a name needs its coordinates and no name has none.
		if rapid.Bool().Draw(rt, "weather_has_place") {
			s.WeatherPlace = rapid.SampledFrom([]string{"Oslo, Norway", "Quito, Ecuador", "Wellington, New Zealand"}).Draw(rt, "weather_place")
			s.WeatherLat = float64(rapid.IntRange(-9000, 9000).Draw(rt, "weather_lat")) / 100
			s.WeatherLon = float64(rapid.IntRange(-18000, 18000).Draw(rt, "weather_lon")) / 100
		}
		paths = append(paths, "weather_place", "weather_lat", "weather_lon")
	}
	if rapid.Bool().Draw(rt, "stemperatureunit") {
		s.TemperatureUnit = pb.TemperatureUnit(rapid.IntRange(1, 3).Draw(rt, "temperature_unit"))
		paths = append(paths, "temperature_unit")
	}
	if rapid.Bool().Draw(rt, "sonboarding") {
		s.OnboardingPending = rapid.Bool().Draw(rt, "onboarding_pending")
		paths = append(paths, "onboarding_pending")
	}
	if rapid.Bool().Draw(rt, "slifetimeoffer") {
		s.LifetimeOfferSeen = rapid.Bool().Draw(rt, "lifetime_offer_seen")
		paths = append(paths, "lifetime_offer_seen")
	}
	if rapid.Bool().Draw(rt, "snavhidden") {
		s.NavHidden = rapid.Bool().Draw(rt, "nav_hidden")
		paths = append(paths, "nav_hidden")
	}
	if rapid.Bool().Draw(rt, "slanguage") {
		s.Language = rapid.SampledFrom([]string{"", "ru", "pt-BR"}).Draw(rt, "language")
		paths = append(paths, "language")
	}
	if rapid.Bool().Draw(rt, "sassistants") {
		s.AssistantsMoney, s.AssistantsJournal = rapid.Bool().Draw(rt, "assistants_money"), rapid.Bool().Draw(rt, "assistants_journal")
		paths = append(paths, "assistants_money", "assistants_journal")
	}
	if rapid.Bool().Draw(rt, "slifepages") {
		s.LifePages = pb.LifePages(rapid.IntRange(0, 2).Draw(rt, "life_pages"))
		paths = append(paths, "life_pages")
	}
	if rapid.Bool().Draw(rt, "scompletionsound") {
		s.CompletionSound = pb.CompletionSound(rapid.IntRange(1, 3).Draw(rt, "completion_sound"))
		paths = append(paths, "completion_sound")
	}
	if rapid.Bool().Draw(rt, "spinned") { // a goal id or none, never looked up (goals spec §4.5)
		if rapid.Bool().Draw(rt, "spinnedset") {
			s.PinnedGoalId = w.id()
		}
		paths = append(paths, "pinned_goal_id")
	}
	if rapid.Bool().Draw(rt, "spinnedlist") { // both fields, as the web writes them (ADR 0090)
		s.PinnedGoalId = ""
		for range rapid.IntRange(0, 3).Draw(rt, "pinned_goals") {
			s.PinnedGoalIds = append(s.PinnedGoalIds, w.id())
			s.PinnedGoalId = s.PinnedGoalIds[0]
		}
		if !slices.Contains(paths, "pinned_goal_id") {
			paths = append(paths, "pinned_goal_id")
		}
		paths = append(paths, "pinned_goal_ids")
	}
	masked := map[string]bool{}
	for _, p := range paths {
		masked[p] = true
	}
	for _, f := range settingsFields {
		if prev, ok := w.touch[id+"/"+f]; ok && prev != c.name {
			if masked[f] {
				w.hits[hitSettingsSameField] = true
			} else {
				w.hits[hitSettingsOtherField] = true
			}
		}
	}
	m := w.newMut(pb.EntityKind_ENTITY_KIND_USER_SETTINGS, id, pb.Op_OP_UPDATE)
	m.Patch, m.Mask = &pb.Mutation_UserSettings{UserSettings: s}, mask(paths...)
	w.enqueue(c, m)
}
