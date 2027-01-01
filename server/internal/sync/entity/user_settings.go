package entity

import (
	"context"
	"errors"
	"fmt"
	"math"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"google.golang.org/protobuf/proto"

	"todopia/server/internal/planner"
	"todopia/server/internal/planner/settings"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

// UserSettingsRow is the row type of the user_settings entity.
type UserSettingsRow struct{ settings.Settings }

// ID implements Row.
func (r UserSettingsRow) ID() uuid.UUID { return r.Settings.ID }

// Kind implements Row.
func (UserSettingsRow) Kind() pb.EntityKind { return pb.EntityKind_ENTITY_KIND_USER_SETTINGS }

// UserSettingsCodec is the Entity of kind user_settings. The server creates a
// member's row with the workspace (engine.CreatePersonalWorkspaceTx, through
// Write); a mutation can only UPDATE it, the planner rejects every other op.
// Validate needs the mutating user: it reads it from the context (WithActor).
type UserSettingsCodec struct{}

var userSettingsMask = maskRules{
	allowed: set("week_start", "time_format", "default_duration_min", "title_case", "hide_completed", "completion_sound", "highlight_weekends", "celebrations_off", "day_progress_today_only", "motto", "motto_hidden", "hide_notes", "hide_completed_subtasks", "theme", "theme_light", "theme_dark", "cursor_size", "sidebar_covers", "app_icon", "mascot_off", "mascot_sounds_off", "mascot_lighting", "night_hidden", "night_start_min", "night_end_min", "weather", "weather_place", "weather_lat", "weather_lon", "temperature_unit", "onboarding_pending", "done_keeps_date", "delete_needs_mod", "weekly_report_off", "timezone", "default_reminders_timed", "default_reminders_all_day", "pinned_goal_id", "stronger_grid", "tab_navigation_off", "pinned_goal_ids", "lifetime_offer_seen", "nav_hidden", "language", "assistants_money", "assistants_journal", "life_pages"),
	owned:   set("id", "workspace_id", "user_id", "created_at", "updated_at", "deleted_at", "trash_batch_id"),
}

// Kind implements Entity.
func (UserSettingsCodec) Kind() pb.EntityKind { return pb.EntityKind_ENTITY_KIND_USER_SETTINGS }

func asUserSettings(r Row) (*settings.Settings, error) {
	switch v := r.(type) {
	case nil:
		return nil, nil
	case UserSettingsRow:
		s := v.Settings
		return &s, nil
	default:
		return nil, wrongRow("user_settings", r)
	}
}

// userSettingsFromDB converts a stored row; a default list that is not a list
// of stored reminders is an infrastructure error (only the codec writes it).
func userSettingsFromDB(r q.UserSetting) (settings.Settings, error) {
	timed, err := remindersFromJSON(r.DefaultRemindersTimed)
	if err != nil {
		return settings.Settings{}, fmt.Errorf("user_settings %s: %w", goUUID(r.ID), err)
	}
	allDay, err := remindersFromJSON(r.DefaultRemindersAllDay)
	if err != nil {
		return settings.Settings{}, fmt.Errorf("user_settings %s: %w", goUUID(r.ID), err)
	}
	return settings.Settings{
		ID: goUUID(r.ID), WorkspaceID: goUUID(r.WorkspaceID), UserID: goUUID(r.UserID),
		WeekStart: uint8(r.WeekStart), TimeFormat: uint8(r.TimeFormat), DefaultDurationMin: r.DefaultDurationMin, TitleCase: r.TitleCase, HideCompleted: r.HideCompleted, CompletionSound: uint8(r.CompletionSound), HighlightWeekends: r.HighlightWeekends, CelebrationsOff: r.CelebrationsOff, DayProgressTodayOnly: r.DayProgressTodayOnly, Motto: r.Motto, MottoHidden: r.MottoHidden, HideNotes: r.HideNotes, HideCompletedSubtasks: r.HideCompletedSubtasks, Theme: r.Theme, ThemeLight: r.ThemeLight, ThemeDark: r.ThemeDark, CursorSize: uint8(r.CursorSize), SidebarCovers: uint8(r.SidebarCovers), AppIcon: uint8(r.AppIcon), MascotOff: r.MascotOff, MascotSoundsOff: r.MascotSoundsOff, MascotLighting: uint8(r.MascotLighting), NightHidden: r.NightHidden, NightStartMin: r.NightStartMin, NightEndMin: r.NightEndMin,
		Weather: uint8(r.Weather), WeatherPlace: r.WeatherPlace, WeatherLat: r.WeatherLat, WeatherLon: r.WeatherLon, TemperatureUnit: uint8(r.TemperatureUnit), OnboardingPending: r.OnboardingPending, DoneKeepsDate: r.DoneKeepsDate, DeleteNeedsMod: r.DeleteNeedsMod, WeeklyReportOff: r.WeeklyReportOff, StrongerGrid: r.StrongerGrid, TabNavigationOff: r.TabNavigationOff, LifetimeOfferSeen: r.LifetimeOfferSeen, NavHidden: r.NavHidden, Language: r.Language, AssistantsMoney: r.AssistantsMoney, AssistantsJournal: r.AssistantsJournal, LifePages: uint8(r.LifePages),
		Timezone: r.Timezone, DefaultTimed: timed, DefaultAllDay: allDay, PinnedGoalID: goUUIDp(r.PinnedGoalID), PinnedGoalIDs: pinnedFromDB(r.PinnedGoalIds),
		CreatedAt: goTS(r.CreatedAt), UpdatedAt: goTS(r.UpdatedAt),
	}, nil
}

func pinnedFromDB(ids []pgtype.UUID) []uuid.UUID {
	var out []uuid.UUID
	for _, g := range ids {
		out = append(out, goUUID(g))
	}
	return out
}

func pinnedToDB(ids []uuid.UUID) []pgtype.UUID {
	out := make([]pgtype.UUID, len(ids)) // never nil: the column is NOT NULL
	for i, g := range ids {
		out[i] = pgUUID(g)
	}
	return out
}

func pinnedToPB(ids []uuid.UUID) []string {
	var out []string
	for _, g := range ids {
		out = append(out, g.String())
	}
	return out
}

// pinnedFromPB parses the ids; an empty one is the zero UUID, which the planner refuses.
func pinnedFromPB(ids []string) ([]uuid.UUID, error) {
	var out []uuid.UUID
	for _, v := range ids {
		g, err := parseUUID("pinned_goal_ids", v)
		if err != nil {
			return nil, err
		}
		out = append(out, g)
	}
	return out, nil
}

// roundCoord rounds a coordinate to 2 decimals (about a kilometre), the precision the weather place is stored and
// fetched at. A non-finite value is returned as it is: the planner's Validate refuses it.
func roundCoord(x float64) float64 {
	if math.IsNaN(x) || math.IsInf(x, 0) {
		return x
	}
	return math.Round(x*100) / 100
}

// narrow8 converts a wire value to the domain's uint8 without wrapping: a value
// that does not fit is a reject, never a different valid value (256 -> 0).
func narrow8(field string, v int64) (uint8, *planner.Error) {
	if v < 0 || v > math.MaxUint8 {
		return 0, planner.Reject(planner.CodeInvalid, "%s %d is out of range", field, v)
	}
	return uint8(v), nil
}

// narrow32 is narrow8 for the duration (int32).
func narrow32(field string, v uint32) (int32, *planner.Error) {
	if v > math.MaxInt32 {
		return 0, planner.Reject(planner.CodeInvalid, "%s %d is out of range", field, v)
	}
	return int32(v), nil
}

// Load implements Entity.
func (UserSettingsCodec) Load(ctx context.Context, tx pgx.Tx, ws, id uuid.UUID) (Row, bool, error) {
	r, err := q.New(tx).GetUserSettings(ctx, pgUUID(id))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, fmt.Errorf("load user_settings: %w", err)
	}
	if goUUID(r.WorkspaceID) != ws {
		return nil, false, nil
	}
	s, err := userSettingsFromDB(r)
	if err != nil {
		return nil, false, err
	}
	return UserSettingsRow{s}, true, nil
}

// Merge implements Entity. A create merges like an update; the planner rejects
// the CREATE in Validate.
func (UserSettingsCodec) Merge(cur Row, patch proto.Message, mask []string, ws, id uuid.UUID) (Row, error) {
	create := cur == nil
	s := settings.Settings{ID: id, WorkspaceID: ws}
	if !create {
		c, err := asUserSettings(cur)
		if err != nil {
			return nil, err
		}
		s = *c
	}
	if e := userSettingsMask.check("user_settings", mask, create); e != nil {
		return nil, e
	}
	p, e := patchAs[*pb.UserSettings]("user_settings", patch, mask)
	if e != nil {
		return nil, e
	}
	for _, path := range mask {
		switch path {
		case "week_start":
			if s.WeekStart, e = narrow8(path, int64(p.GetWeekStart())); e != nil {
				return nil, e
			}
		case "time_format":
			if s.TimeFormat, e = narrow8(path, int64(p.GetTimeFormat())); e != nil {
				return nil, e
			}
		case "default_duration_min":
			if s.DefaultDurationMin, e = narrow32(path, p.GetDefaultDurationMin()); e != nil {
				return nil, e
			}
		case "timezone":
			s.Timezone = p.GetTimezone()
		case "default_reminders_timed":
			if s.DefaultTimed, e = remindersFromPB(path, p.GetDefaultRemindersTimed()); e != nil {
				return nil, e
			}
		case "default_reminders_all_day":
			if s.DefaultAllDay, e = remindersFromPB(path, p.GetDefaultRemindersAllDay()); e != nil {
				return nil, e
			}
		case "title_case":
			s.TitleCase = p.GetTitleCase()
		case "hide_completed":
			s.HideCompleted = p.GetHideCompleted()
		case "highlight_weekends":
			s.HighlightWeekends = p.GetHighlightWeekends()
		case "celebrations_off":
			s.CelebrationsOff = p.GetCelebrationsOff()
		case "day_progress_today_only":
			s.DayProgressTodayOnly = p.GetDayProgressTodayOnly()
		case "motto":
			s.Motto = p.GetMotto()
		case "motto_hidden":
			s.MottoHidden = p.GetMottoHidden()
		case "theme":
			s.Theme = p.GetTheme()
		case "theme_light":
			s.ThemeLight = p.GetThemeLight()
		case "theme_dark":
			s.ThemeDark = p.GetThemeDark()
		case "cursor_size":
			if s.CursorSize, e = narrow8(path, int64(p.GetCursorSize())); e != nil {
				return nil, e
			}
		case "sidebar_covers":
			if s.SidebarCovers, e = narrow8(path, int64(p.GetSidebarCovers())); e != nil {
				return nil, e
			}
		case "app_icon":
			if s.AppIcon, e = narrow8(path, int64(p.GetAppIcon())); e != nil {
				return nil, e
			}
		case "mascot_off":
			s.MascotOff = p.GetMascotOff()
		case "mascot_sounds_off":
			s.MascotSoundsOff = p.GetMascotSoundsOff()
		case "mascot_lighting":
			if s.MascotLighting, e = narrow8(path, int64(p.GetMascotLighting())); e != nil {
				return nil, e
			}
		case "night_hidden":
			s.NightHidden = p.GetNightHidden()
		case "night_start_min":
			s.NightStartMin = p.GetNightStartMin()
		case "night_end_min":
			s.NightEndMin = p.GetNightEndMin()
		case "weather":
			if s.Weather, e = narrow8(path, int64(p.GetWeather())); e != nil {
				return nil, e
			}
		case "weather_place":
			s.WeatherPlace = p.GetWeatherPlace()
		case "weather_lat":
			s.WeatherLat = roundCoord(p.GetWeatherLat())
		case "weather_lon":
			s.WeatherLon = roundCoord(p.GetWeatherLon())
		case "onboarding_pending":
			s.OnboardingPending = p.GetOnboardingPending()
		case "temperature_unit":
			if s.TemperatureUnit, e = narrow8(path, int64(p.GetTemperatureUnit())); e != nil {
				return nil, e
			}
		case "hide_notes":
			s.HideNotes = p.GetHideNotes()
		case "hide_completed_subtasks":
			s.HideCompletedSubtasks = p.GetHideCompletedSubtasks()
		case "done_keeps_date":
			// Retired (owner 2026-12-11): no client reads it; still stored, so a build that sends it syncs.
			s.DoneKeepsDate = p.GetDoneKeepsDate()
		case "delete_needs_mod":
			s.DeleteNeedsMod = p.GetDeleteNeedsMod()
		case "weekly_report_off":
			s.WeeklyReportOff = p.GetWeeklyReportOff()
		case "stronger_grid":
			s.StrongerGrid = p.GetStrongerGrid()
		case "tab_navigation_off":
			s.TabNavigationOff = p.GetTabNavigationOff()
		case "lifetime_offer_seen":
			s.LifetimeOfferSeen = p.GetLifetimeOfferSeen()
		case "nav_hidden":
			s.NavHidden = p.GetNavHidden()
		case "language":
			s.Language = p.GetLanguage()
		case "assistants_money":
			s.AssistantsMoney = p.GetAssistantsMoney()
		case "assistants_journal":
			s.AssistantsJournal = p.GetAssistantsJournal()
		case "life_pages":
			if s.LifePages, e = narrow8(path, int64(p.GetLifePages())); e != nil {
				return nil, e
			}
		case "completion_sound":
			if s.CompletionSound, e = narrow8(path, int64(p.GetCompletionSound())); e != nil {
				return nil, e
			}
		case "pinned_goal_id": // "" = none; never looked up (a missing or trashed goal reads as none)
			g, err := parseUUIDp(path, p.GetPinnedGoalId())
			if err != nil {
				return nil, planner.Reject(planner.CodeInvalid, "user_settings field %q: %v", path, err)
			}
			s.PinnedGoalID = g
		case "pinned_goal_ids":
			ids, err := pinnedFromPB(p.GetPinnedGoalIds())
			if err != nil {
				return nil, planner.Reject(planner.CodeInvalid, "user_settings field %q: %v", path, err)
			}
			s.PinnedGoalIDs = ids
		}
	}
	return UserSettingsRow{s}, nil
}

// SetTrash implements Entity. A settings row is never trashed.
func (UserSettingsCodec) SetTrash(Row, *time.Time, *uuid.UUID, time.Time) (Row, error) {
	return nil, planner.Reject(planner.CodeInvalid, "settings can only be updated")
}

// Validate implements Entity. The mutating user comes from the context
// (WithActor); its absence on an UPDATE is a wiring bug, not a reject.
func (UserSettingsCodec) Validate(ctx context.Context, _ pgx.Tx, _ uuid.UUID, _, next Row, op planner.Op, now time.Time) (Row, error) {
	n, err := asUserSettings(next)
	if err != nil || n == nil {
		return nil, errors.Join(err, errors.New("entity: Validate needs a user_settings row"))
	}
	var f settings.Facts
	if op == planner.OpUpdate {
		actor, ok := ActorFrom(ctx)
		if !ok {
			return nil, errors.New("entity: user_settings Validate needs the mutating user in the context (entity.WithActor)")
		}
		f.Actor = actor
		n.UpdatedAt = micro(now)
	}
	if e := settings.Validate(*n, op, f); e != nil {
		return nil, e
	}
	return UserSettingsRow{*n}, nil
}

// MayCascade implements CascadeChecker.
func (UserSettingsCodec) MayCascade(_, _ Row, _ planner.Op) bool { return false }

// Cascade implements Entity. Settings have no dependents.
func (UserSettingsCodec) Cascade(context.Context, pgx.Tx, uuid.UUID, Row, Row, planner.Op) ([]Out, error) {
	return nil, nil
}

// Write implements Entity. A purge never reaches it (the planner rejects it);
// an insert is the server's provisioning of a new member's row.
func (c UserSettingsCodec) Write(ctx context.Context, tx pgx.Tx, r Row, op planner.Op, existed bool) error {
	return c.WriteTo(ctx, q.New(tx), r, op, existed)
}

// WriteTo implements QueryWriter.
func (UserSettingsCodec) WriteTo(ctx context.Context, qs *q.Queries, r Row, op planner.Op, existed bool) error {
	s, err := asUserSettings(r)
	if err != nil || s == nil {
		return errors.Join(err, errors.New("entity: Write needs a user_settings row"))
	}
	if op == planner.OpPurge {
		return errors.New("entity: user_settings are never purged")
	}
	if s.CreatedAt.IsZero() || s.UpdatedAt.IsZero() {
		return errors.New("entity: user_settings row has no created_at/updated_at")
	}
	timed, err := remindersJSON(s.DefaultTimed)
	if err != nil {
		return err
	}
	allDay, err := remindersJSON(s.DefaultAllDay)
	if err != nil {
		return err
	}
	if !existed {
		err = qs.InsertUserSettings(ctx, q.InsertUserSettingsParams{
			ID: pgUUID(s.ID), WorkspaceID: pgUUID(s.WorkspaceID), UserID: pgUUID(s.UserID),
			WeekStart: int16(s.WeekStart), TimeFormat: int16(s.TimeFormat), DefaultDurationMin: s.DefaultDurationMin,
			TitleCase: s.TitleCase, HideCompleted: s.HideCompleted, CompletionSound: int16(s.CompletionSound), HighlightWeekends: s.HighlightWeekends, CelebrationsOff: s.CelebrationsOff, DayProgressTodayOnly: s.DayProgressTodayOnly, Motto: s.Motto, MottoHidden: s.MottoHidden, HideNotes: s.HideNotes, HideCompletedSubtasks: s.HideCompletedSubtasks, Theme: s.Theme, ThemeLight: s.ThemeLight, ThemeDark: s.ThemeDark, CursorSize: int16(s.CursorSize), SidebarCovers: int16(s.SidebarCovers), AppIcon: int16(s.AppIcon), MascotOff: s.MascotOff, MascotSoundsOff: s.MascotSoundsOff, MascotLighting: int16(s.MascotLighting), NightHidden: s.NightHidden, NightStartMin: s.NightStartMin, NightEndMin: s.NightEndMin, Weather: int16(s.Weather), WeatherPlace: s.WeatherPlace, WeatherLat: s.WeatherLat, WeatherLon: s.WeatherLon, TemperatureUnit: int16(s.TemperatureUnit), OnboardingPending: s.OnboardingPending, DoneKeepsDate: s.DoneKeepsDate, DeleteNeedsMod: s.DeleteNeedsMod, WeeklyReportOff: s.WeeklyReportOff, StrongerGrid: s.StrongerGrid, TabNavigationOff: s.TabNavigationOff, LifetimeOfferSeen: s.LifetimeOfferSeen, NavHidden: s.NavHidden, Language: s.Language, AssistantsMoney: s.AssistantsMoney, AssistantsJournal: s.AssistantsJournal, LifePages: int16(s.LifePages), CreatedAt: pgTS(s.CreatedAt), UpdatedAt: pgTS(s.UpdatedAt),
			Timezone: s.Timezone, DefaultRemindersTimed: timed, DefaultRemindersAllDay: allDay, PinnedGoalID: pgUUIDp(s.PinnedGoalID), PinnedGoalIds: pinnedToDB(s.PinnedGoalIDs),
		})
	} else {
		err = qs.UpdateUserSettings(ctx, q.UpdateUserSettingsParams{
			ID: pgUUID(s.ID), WeekStart: int16(s.WeekStart), TimeFormat: int16(s.TimeFormat),
			DefaultDurationMin: s.DefaultDurationMin, TitleCase: s.TitleCase, HideCompleted: s.HideCompleted, CompletionSound: int16(s.CompletionSound), HighlightWeekends: s.HighlightWeekends, CelebrationsOff: s.CelebrationsOff, DayProgressTodayOnly: s.DayProgressTodayOnly, Motto: s.Motto, MottoHidden: s.MottoHidden, HideNotes: s.HideNotes, HideCompletedSubtasks: s.HideCompletedSubtasks, Theme: s.Theme, ThemeLight: s.ThemeLight, ThemeDark: s.ThemeDark, CursorSize: int16(s.CursorSize), SidebarCovers: int16(s.SidebarCovers), AppIcon: int16(s.AppIcon), MascotOff: s.MascotOff, MascotSoundsOff: s.MascotSoundsOff, MascotLighting: int16(s.MascotLighting), NightHidden: s.NightHidden, NightStartMin: s.NightStartMin, NightEndMin: s.NightEndMin, Weather: int16(s.Weather), WeatherPlace: s.WeatherPlace, WeatherLat: s.WeatherLat, WeatherLon: s.WeatherLon, TemperatureUnit: int16(s.TemperatureUnit), OnboardingPending: s.OnboardingPending, DoneKeepsDate: s.DoneKeepsDate, DeleteNeedsMod: s.DeleteNeedsMod, WeeklyReportOff: s.WeeklyReportOff, StrongerGrid: s.StrongerGrid, TabNavigationOff: s.TabNavigationOff, LifetimeOfferSeen: s.LifetimeOfferSeen, NavHidden: s.NavHidden, Language: s.Language, AssistantsMoney: s.AssistantsMoney, AssistantsJournal: s.AssistantsJournal, LifePages: int16(s.LifePages), UpdatedAt: pgTS(s.UpdatedAt),
			Timezone: s.Timezone, DefaultRemindersTimed: timed, DefaultRemindersAllDay: allDay, PinnedGoalID: pgUUIDp(s.PinnedGoalID), PinnedGoalIds: pinnedToDB(s.PinnedGoalIDs),
		})
	}
	if err != nil {
		return fmt.Errorf("write user_settings: %w", err)
	}
	return nil
}

// Encode implements Entity.
func (UserSettingsCodec) Encode(r Row) ([]byte, error) {
	s, err := asUserSettings(r)
	if err != nil || s == nil {
		return nil, errors.Join(err, errors.New("entity: Encode needs a user_settings row"))
	}
	return proto.MarshalOptions{Deterministic: true}.Marshal(ToPBUserSettings(*s))
}

// EncodeChange implements ChangeEncoder.
func (UserSettingsCodec) EncodeChange(r Row, into *pb.Change) ([]byte, error) {
	s, err := asUserSettings(r)
	if err != nil || s == nil {
		return nil, errors.Join(err, errors.New("entity: Encode needs a user_settings row"))
	}
	m := ToPBUserSettings(*s)
	b, err := proto.MarshalOptions{Deterministic: true}.Marshal(m)
	if err != nil {
		return nil, err
	}
	into.Row = &pb.Change_UserSettings{UserSettings: m}
	return b, nil
}

// Restore implements Entity. A settings row is never trashed, so there is
// nothing to restore.
func (UserSettingsCodec) Restore(context.Context, pgx.Tx, uuid.UUID, uuid.UUID, uuid.UUID, time.Time) ([]Row, *planner.Error, error) {
	return nil, planner.Reject(planner.CodeInvalid, "settings can only be updated"), nil
}

// ToPBUserSettings converts domain settings to their protocol message.
func ToPBUserSettings(s settings.Settings) *pb.UserSettings {
	return &pb.UserSettings{
		Id: s.ID.String(), WorkspaceId: s.WorkspaceID.String(), UserId: s.UserID.String(),
		WeekStart: uint32(s.WeekStart), TimeFormat: pb.TimeFormat(s.TimeFormat), DefaultDurationMin: uint32(s.DefaultDurationMin), TitleCase: s.TitleCase, HideCompleted: s.HideCompleted, CompletionSound: pb.CompletionSound(s.CompletionSound), HighlightWeekends: s.HighlightWeekends, CelebrationsOff: s.CelebrationsOff, DayProgressTodayOnly: s.DayProgressTodayOnly, Motto: s.Motto, MottoHidden: s.MottoHidden, HideNotes: s.HideNotes, HideCompletedSubtasks: s.HideCompletedSubtasks,
		Theme: s.Theme, ThemeLight: s.ThemeLight, ThemeDark: s.ThemeDark, CursorSize: pb.CursorSize(s.CursorSize), SidebarCovers: pb.SidebarCovers(s.SidebarCovers), AppIcon: pb.AppIcon(s.AppIcon),
		MascotOff: s.MascotOff, MascotSoundsOff: s.MascotSoundsOff, MascotLighting: pb.MascotLighting(s.MascotLighting),
		NightHidden: s.NightHidden, NightStartMin: s.NightStartMin, NightEndMin: s.NightEndMin,
		Weather: pb.WeatherMode(s.Weather), WeatherPlace: s.WeatherPlace, WeatherLat: s.WeatherLat, WeatherLon: s.WeatherLon, TemperatureUnit: pb.TemperatureUnit(s.TemperatureUnit), OnboardingPending: s.OnboardingPending,
		DoneKeepsDate: s.DoneKeepsDate, DeleteNeedsMod: s.DeleteNeedsMod, WeeklyReportOff: s.WeeklyReportOff, StrongerGrid: s.StrongerGrid, TabNavigationOff: s.TabNavigationOff, LifetimeOfferSeen: s.LifetimeOfferSeen, NavHidden: s.NavHidden, Language: s.Language, AssistantsMoney: s.AssistantsMoney, AssistantsJournal: s.AssistantsJournal, LifePages: pb.LifePages(s.LifePages),
		CreatedAt: pbTSv(s.CreatedAt), UpdatedAt: pbTSv(s.UpdatedAt),
		Timezone: s.Timezone, DefaultRemindersTimed: remindersToPB(s.DefaultTimed), DefaultRemindersAllDay: remindersToPB(s.DefaultAllDay),
		PinnedGoalId: pbUUIDp(s.PinnedGoalID), PinnedGoalIds: pinnedToPB(s.PinnedGoalIDs),
	}
}

// FromPBUserSettings converts protocol settings to the domain type; malformed
// ids or timestamps, or a value outside the domain's integer types, are an
// error. Empty ids decode to the zero UUID.
func FromPBUserSettings(m *pb.UserSettings) (settings.Settings, error) {
	var s settings.Settings
	var err error
	fail := func(err error) (settings.Settings, error) { return settings.Settings{}, err }
	if s.ID, err = parseUUID("id", m.GetId()); err != nil {
		return fail(err)
	}
	if s.WorkspaceID, err = parseUUID("workspace_id", m.GetWorkspaceId()); err != nil {
		return fail(err)
	}
	if s.UserID, err = parseUUID("user_id", m.GetUserId()); err != nil {
		return fail(err)
	}
	if s.WeekStart, err = narrowErr(narrow8("week_start", int64(m.GetWeekStart()))); err != nil {
		return fail(err)
	}
	if s.TimeFormat, err = narrowErr(narrow8("time_format", int64(m.GetTimeFormat()))); err != nil {
		return fail(err)
	}
	if s.DefaultDurationMin, err = narrowErr(narrow32("default_duration_min", m.GetDefaultDurationMin())); err != nil {
		return fail(err)
	}
	s.Timezone = m.GetTimezone()
	var e *planner.Error
	if s.DefaultTimed, e = remindersFromPB("default_reminders_timed", m.GetDefaultRemindersTimed()); e != nil {
		return fail(e)
	}
	if s.DefaultAllDay, e = remindersFromPB("default_reminders_all_day", m.GetDefaultRemindersAllDay()); e != nil {
		return fail(e)
	}
	s.TitleCase = m.GetTitleCase()
	s.HideCompleted = m.GetHideCompleted()
	s.HighlightWeekends = m.GetHighlightWeekends()
	s.CelebrationsOff = m.GetCelebrationsOff()
	s.DayProgressTodayOnly = m.GetDayProgressTodayOnly()
	s.Motto = m.GetMotto()
	s.MottoHidden = m.GetMottoHidden()
	s.Theme = m.GetTheme()
	s.ThemeLight = m.GetThemeLight()
	s.ThemeDark = m.GetThemeDark()
	if s.CursorSize, err = narrowErr(narrow8("cursor_size", int64(m.GetCursorSize()))); err != nil {
		return fail(err)
	}
	if s.SidebarCovers, err = narrowErr(narrow8("sidebar_covers", int64(m.GetSidebarCovers()))); err != nil {
		return fail(err)
	}
	if s.AppIcon, err = narrowErr(narrow8("app_icon", int64(m.GetAppIcon()))); err != nil {
		return fail(err)
	}
	s.MascotOff = m.GetMascotOff()
	s.MascotSoundsOff = m.GetMascotSoundsOff()
	if s.MascotLighting, err = narrowErr(narrow8("mascot_lighting", int64(m.GetMascotLighting()))); err != nil {
		return fail(err)
	}
	s.NightHidden, s.NightStartMin, s.NightEndMin = m.GetNightHidden(), m.GetNightStartMin(), m.GetNightEndMin()
	if s.Weather, err = narrowErr(narrow8("weather", int64(m.GetWeather()))); err != nil {
		return fail(err)
	}
	s.WeatherPlace = m.GetWeatherPlace()
	s.WeatherLat = m.GetWeatherLat()
	s.WeatherLon = m.GetWeatherLon()
	s.OnboardingPending = m.GetOnboardingPending()
	if s.TemperatureUnit, err = narrowErr(narrow8("temperature_unit", int64(m.GetTemperatureUnit()))); err != nil {
		return fail(err)
	}
	s.HideNotes = m.GetHideNotes()
	s.HideCompletedSubtasks = m.GetHideCompletedSubtasks()
	s.DoneKeepsDate = m.GetDoneKeepsDate()
	s.DeleteNeedsMod = m.GetDeleteNeedsMod()
	s.WeeklyReportOff = m.GetWeeklyReportOff()
	s.StrongerGrid = m.GetStrongerGrid()
	s.TabNavigationOff = m.GetTabNavigationOff()
	s.LifetimeOfferSeen = m.GetLifetimeOfferSeen()
	s.NavHidden = m.GetNavHidden()
	s.Language = m.GetLanguage()
	s.AssistantsMoney = m.GetAssistantsMoney()
	s.AssistantsJournal = m.GetAssistantsJournal()
	if s.LifePages, err = narrowErr(narrow8("life_pages", int64(m.GetLifePages()))); err != nil {
		return fail(err)
	}
	if s.CompletionSound, err = narrowErr(narrow8("completion_sound", int64(m.GetCompletionSound()))); err != nil {
		return fail(err)
	}
	if s.PinnedGoalID, err = parseUUIDp("pinned_goal_id", m.GetPinnedGoalId()); err != nil {
		return fail(err)
	}
	if s.PinnedGoalIDs, err = pinnedFromPB(m.GetPinnedGoalIds()); err != nil {
		return fail(err)
	}
	if s.CreatedAt, err = tsOrZero("created_at", m.GetCreatedAt()); err != nil {
		return fail(err)
	}
	if s.UpdatedAt, err = tsOrZero("updated_at", m.GetUpdatedAt()); err != nil {
		return fail(err)
	}
	return s, nil
}

// narrowErr turns a narrow8/narrow32 result into a plain error (a nil
// *planner.Error must not become a non-nil error interface).
func narrowErr[T uint8 | int32](v T, e *planner.Error) (T, error) {
	if e != nil {
		return 0, e
	}
	return v, nil
}
