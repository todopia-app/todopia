package tools

import (
	"context"
	"errors"
	"fmt"
	"maps"
	"math"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/fieldmaskpb"

	"todopia/server/internal/assistants/actions"
	"todopia/server/internal/planner"
	"todopia/server/internal/planner/life"
	"todopia/server/internal/planner/reminder"
	"todopia/server/internal/planner/settings"
	"todopia/server/internal/planner/task"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/platform/places"
	"todopia/server/internal/sync/entity"
)

// The person's preferences (ADR 0103): what the settings dialog keeps with the account. A closed list: each is read and
// written by name here, so a new column is not an assistant's to write until somebody puts it in. What is not here is what
// the person alone decides (elsewhere), or what a device keeps for itself.

const (
	toolGetSettings    = "get_settings"
	toolUpdateSettings = "update_settings"
)

// Preferences are the settings as the tools say them: all of them in get_settings' answer, the changed ones in
// update_settings' input.
type Preferences struct {
	Theme      *string `json:"theme,omitempty" jsonschema:"The theme's id (themes lists them), or system: light_theme or dark_theme, as the device is light or dark."`
	LightTheme *string `json:"light_theme,omitempty" jsonschema:"The light theme that system shows."`
	DarkTheme  *string `json:"dark_theme,omitempty" jsonschema:"The dark theme that system shows."`
	Language   *string `json:"language,omitempty" jsonschema:"auto (the device's) or one of en, es, de, fr, it, pt, pl, nl, ru, uk, hi, ja, ko, ro, cs, sv, el, hu, da, fi, nb, sk, bg, hr, sl, lt, lv, et, sr."`
	TimeZone   *string `json:"time_zone,omitempty" jsonschema:"An IANA name (Europe/Berlin): the clock reminders of all-day tasks go by, and these tools."`
	TimeFormat *string `json:"time_format,omitempty" jsonschema:"24h or 12h."`
	WeekStart  *string `json:"week_start,omitempty" jsonschema:"auto (as in the person's country) or a day, monday to sunday."`

	DefaultDuration        *int          `json:"default_duration_min,omitempty" jsonschema:"How long a new task at a time is, in minutes: 5 to 1440, a multiple of 5."`
	DefaultTimedReminders  *[]ReminderIn `json:"default_reminders_timed,omitempty" jsonschema:"The reminders a new task at a time gets; [] for none."`
	DefaultAllDayReminders *[]ReminderIn `json:"default_reminders_all_day,omitempty" jsonschema:"The reminders a new all-day task gets; [] for none."`

	Motto        *string `json:"motto,omitempty" jsonschema:"One line in the top bar, at most 120 characters; an empty one removes it."`
	MottoShown   *bool   `json:"motto_shown,omitempty"`
	SideMenu     *bool   `json:"side_menu_shown,omitempty" jsonschema:"The menu with the pages beside the calendar: Today, habits, books, money and the others."`
	Celebrations *bool   `json:"celebrations,omitempty" jsonschema:"The small fanfare when a day's tasks are all done."`
	Sound        *string `json:"completion_sound,omitempty" jsonschema:"What a finished task sounds like: bubble, glass or off."`
	TitleCase    *bool   `json:"title_case,omitempty" jsonschema:"Shows task titles With Capitals."`

	CompletedShown         *bool   `json:"completed_shown,omitempty" jsonschema:"Whether the lists in the sidebar show completed tasks."`
	CompletedSubtasksShown *bool   `json:"completed_subtasks_shown,omitempty"`
	NotesShown             *bool   `json:"notes_shown,omitempty" jsonschema:"Whether the lists in the sidebar show notes."`
	WeekendsHighlighted    *bool   `json:"weekends_highlighted,omitempty"`
	StrongerGrid           *bool   `json:"stronger_grid,omitempty" jsonschema:"Clearer lines in the calendar."`
	DayProgress            *string `json:"day_progress,omitempty" jsonschema:"The ring of done tasks on the calendar's days: every_day or today."`
	NightHidden            *bool   `json:"night_hidden,omitempty" jsonschema:"Folds the night's hours in the calendar."`
	NightStart             *string `json:"night_start,omitempty" jsonschema:"HH:MM, on a quarter of an hour."`
	NightEnd               *string `json:"night_end,omitempty" jsonschema:"HH:MM, on a quarter of an hour."`

	Weather      *string `json:"weather,omitempty" jsonschema:"The forecast in the calendar: off, day, or hours (by day and by hour)."`
	WeatherPlace *string `json:"weather_place,omitempty" jsonschema:"The city the forecast is for (Paris, or Paris, France); an empty one removes it. Read back which city was found and say it to the person."`
	Temperature  *string `json:"temperature_unit,omitempty" jsonschema:"auto, c or f."`

	Mascot         *bool   `json:"mascot_shown,omitempty" jsonschema:"The 3D character in the top bar."`
	MascotSounds   *bool   `json:"mascot_sounds,omitempty"`
	MascotLighting *string `json:"mascot_lighting,omitempty" jsonschema:"classic or soft."`
	AppIcon        *string `json:"app_icon,omitempty" jsonschema:"minimal, realistic or standard."`
	Cursor         *string `json:"cursor,omitempty" jsonschema:"The theme's own pointer: off, small, medium or big."`

	DeleteKey     *string `json:"delete_key,omitempty" jsonschema:"What deletes a selected task: plain (Delete) or mod (⌘ or Ctrl with Delete)."`
	TabNavigation *bool   `json:"tab_navigation,omitempty" jsonschema:"Whether the Tab key moves around the main screen."`
	WeeklyReport  *bool   `json:"weekly_report,omitempty" jsonschema:"The e-mail with the week's results."`

	Name     *string  `json:"name,omitempty" jsonschema:"What the page Today calls the person, at most 60 characters; an empty one removes it."`
	Currency *string  `json:"currency,omitempty" jsonschema:"The main currency sums are written in, as EUR. Changing it converts nothing that is written down."`
	Sky      *string  `json:"sky,omitempty" jsonschema:"The picture on Today: outside (as the day is now) or own_hour (always at sky_hour)."`
	SkyHour  *float64 `json:"sky_hour,omitempty" jsonschema:"5 to 24, as 20.5 for half past eight in the evening; it makes sky own_hour."`
}

// ThemeOut is a theme a person can choose.
type ThemeOut struct {
	ID   string `json:"id"`
	Kind string `json:"kind" jsonschema:"light or dark."`
}

// ElsewhereOut is something only the person can do, and where.
type ElsewhereOut struct {
	What  string `json:"what"`
	Where string `json:"where"`
}

// SettingsOut is get_settings' answer.
type SettingsOut struct {
	Settings        Preferences    `json:"settings"`
	Themes          []ThemeOut     `json:"themes"`
	MoneyOpen       bool           `json:"money_open" jsonschema:"Whether the person lets assistants see Money. Only they can change it."`
	JournalOpen     bool           `json:"journal_open" jsonschema:"Whether the person lets assistants see the Journal. Only they can change it."`
	OnlyByThePerson []ElsewhereOut `json:"only_by_the_person" jsonschema:"What these tools cannot do and where in todopia the person does it: tell them where."`
}

// UpdateSettingsIn is update_settings' input.
type UpdateSettingsIn struct {
	Settings Preferences `json:"settings" jsonschema:"Only what is to change."`
	Summary  string      `json:"summary,omitempty" jsonschema:"The change in one line of at most 120 characters, as the person will see it in todopia (Switched to the dark theme)."`
}

// UpdateSettingsOut is update_settings' answer.
type UpdateSettingsOut struct {
	ActionID string      `json:"action_id,omitempty" jsonschema:"The id of this change, which names it to undo it; absent when nothing changed."`
	Summary  string      `json:"summary"`
	Settings Preferences `json:"settings" jsonschema:"All of them as they are now."`
	Notes    []string    `json:"notes" jsonschema:"What to tell the person: the city that was found, say."`
	Undo     string      `json:"undo,omitempty" jsonschema:"Where the person undoes the change; tell them."`
}

// elsewhere is what stays the person's own (ADR 0103): an assistant reads texts other people wrote, so it must never be
// able to widen its own access, spend money or lock the person out.
var elsewhere = []ElsewhereOut{
	{"Let assistants see Money or the Journal, or stop it", "Settings → AI assistants → What assistants may see"},
	{"Connect or disconnect an assistant", "Settings → AI assistants"},
	{"Connect or disconnect a calendar (Google, Outlook, iCloud, a link)", "Settings → Connected calendars"},
	{"Password, signing in with Google, GitHub or LinkedIn, signing out, deleting the account", "Settings → Account"},
	{"Pay, change or cancel the plan, export all data as a file", "Settings → Plan"},
	{"Import a file or an account from TickTick, Todoist or Microsoft To Do", "Settings → Import"},
	{"Notifications on this device", "Settings → Reminders"},
	{"How the calendar is shown on this device (day, week, zoom) and how the sidebar groups", "the calendar's and the sidebar's own buttons"},
}

func addGetSettings(s *mcp.Server, t *toolset) {
	add(s, t, readTool(toolGetSettings, "Settings",
		"The person's settings: theme, language, time zone, week and time format, defaults of new tasks, what the lists and the calendar show, "+
			"weather, sounds, main currency and the rest, with the themes there are. Also what only the person can do and where in todopia."), t.getSettings)
}

func addUpdateSettings(s *mcp.Server, t *toolset) {
	add(s, t, writeTool(toolUpdateSettings, "Change settings",
		"Changes the person's settings, those given and no other, in one change they can undo: “make it dark”, “start the week on Sunday”, "+
			"“remind me an hour before by default”. A value todopia does not know changes nothing and says which. What assistants may see, the account, "+
			"the plan and connected calendars are not settings of this tool: get_settings says where the person finds them.", false), t.updateSettings)
}

// Theme ids by whether they are dark (web/src/lib/ui/themes/catalog.ts; TestThemesAreTheWebs).
var themes = []ThemeOut{{"light", "light"}, {"paper", "light"}, {"blossom", "light"}, {"mint", "light"}, {"lavender", "light"}, {"nordic", "light"}, {"ann", "light"},
	{"dark", "dark"}, {"espresso", "dark"}, {"christmas", "dark"}, {"halloween", "dark"}, {"olive", "dark"}, {"forest", "dark"}, {"oled", "dark"}, {"neon", "dark"}, {"midnight", "dark"}}

// languages are the interface's (web/src/lib/core/i18n/languages.ts; TestLanguagesAreTheWebs).
var languages = []string{"en", "es", "de", "fr", "it", "pt", "pl", "nl", "ru", "uk", "hi", "ja", "ko", "ro", "cs", "sv", "el", "hu", "da", "fi", "nb", "sk", "bg", "hr", "sl", "lt", "lv", "et", "sr"}

// The words of the settings that are numbers on the wire, each list from the value 1 on.
var (
	weekDays    = []string{"monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"}
	timeFormats = []string{"24h", "12h"}
	soundWords  = []string{"bubble", "glass", "off"}
	cursorWords = []string{"small", "medium", "big", "off"}
	iconWords   = []string{"minimal", "realistic", "standard"}
	lightWords  = []string{"classic", "soft"}
	skyModes    = []string{"off", "day", "hours"}
	degreeWords = []string{"auto", "c", "f"}
)

// wordOf is words' name of the wire value v, its first value's when v is unset.
func wordOf[E ~int32](words []string, v E) *string {
	return new(words[min(max(int(v), 1), len(words))-1])
}

// readWord reads one of words in any case into its wire value.
func readWord[E ~int32](what, s string, words []string, to *E) error {
	w, err := choice(what, s, "", words...)
	if err == nil && w == "" {
		err = fmt.Errorf("%s must be one of %s", what, strings.Join(words, ", "))
	}
	if err != nil {
		return err
	}
	*to = E(slices.Index(words, w) + 1)
	return nil
}

func quarter(min int32) *string { return new(fmt.Sprintf("%02d:%02d", min/60, min%60)) }

// themeWord is a stored pick as the tools say it, fallback the default's id.
func themeWord(id, fallback string) *string {
	if id == "" {
		id = fallback
	}
	return &id
}

// remindersIn is a default list as an input gives one.
func remindersIn(list []reminder.Reminder) *[]ReminderIn {
	out := make([]ReminderIn, len(list))
	for i, r := range list {
		if r.Kind == reminder.Timed {
			out[i] = ReminderIn{MinutesBefore: new(r.BeforeMin)}
		} else {
			out[i] = ReminderIn{DaysBefore: new(r.DaysBefore), At: *quarter(int32(r.Minute))}
		}
	}
	return &out
}

// lifeDocs are the life pages' settings beside the row (web/src/lib/life/preferences.ts).
var lifeDocs = []string{"doc/settings", "doc/profile"}

// preferencesOf is the settings row s and the life pages' documents as the tools say them.
func preferencesOf(s *pb.UserSettings, r *life.Records) (Preferences, error) {
	d, err := entity.FromPBUserSettings(s)
	if err != nil {
		return Preferences{}, err
	}
	p := Preferences{
		Theme: themeWord(s.Theme, "system"), LightTheme: themeWord(s.ThemeLight, "light"), DarkTheme: themeWord(s.ThemeDark, "dark"),
		Language: themeWord(s.Language, "auto"), TimeZone: &s.Timezone, TimeFormat: wordOf(timeFormats, s.TimeFormat), WeekStart: new("auto"),
		DefaultDuration: new(int(s.DefaultDurationMin)), DefaultTimedReminders: remindersIn(defaultsOf(d.DefaultTimed, reminder.Timed)),
		DefaultAllDayReminders: remindersIn(defaultsOf(d.DefaultAllDay, reminder.AllDay)),
		Motto:                  &s.Motto, MottoShown: new(!s.MottoHidden), SideMenu: new(s.LifePages == pb.LifePages_LIFE_PAGES_ON), Celebrations: new(!s.CelebrationsOff), Sound: wordOf(soundWords, s.CompletionSound),
		TitleCase: &s.TitleCase, CompletedShown: new(!s.HideCompleted), CompletedSubtasksShown: new(!s.HideCompletedSubtasks), NotesShown: new(!s.HideNotes),
		WeekendsHighlighted: &s.HighlightWeekends, StrongerGrid: &s.StrongerGrid, DayProgress: new("every_day"), NightHidden: &s.NightHidden,
		NightStart: quarter(s.NightStartMin), NightEnd: quarter(s.NightEndMin), Weather: wordOf(skyModes, s.Weather), WeatherPlace: &s.WeatherPlace,
		Temperature: wordOf(degreeWords, s.TemperatureUnit), Mascot: new(!s.MascotOff), MascotSounds: new(!s.MascotSoundsOff), MascotLighting: wordOf(lightWords, s.MascotLighting),
		AppIcon: wordOf(iconWords, s.AppIcon), Cursor: wordOf(cursorWords, s.CursorSize), DeleteKey: new("plain"), TabNavigation: new(!s.TabNavigationOff),
		WeeklyReport: new(!s.WeeklyReportOff), Name: new(r.Get(life.Doc, "profile").Text("name", "")), Sky: new("outside"),
	}
	if s.CursorSize == pb.CursorSize_CURSOR_SIZE_UNSPECIFIED {
		p.Cursor = new("medium")
	}
	if s.WeekStart >= 1 && s.WeekStart <= 7 {
		p.WeekStart = &weekDays[s.WeekStart-1]
	}
	if s.DayProgressTodayOnly {
		p.DayProgress = new("today")
	}
	if s.DeleteNeedsMod {
		p.DeleteKey = new("mod")
	}
	doc := r.Get(life.Doc, "settings")
	if c := doc.Text("currency", ""); life.IsCurrency(c) { // none yet: each device shows its own country's
		p.Currency = &c
	}
	if doc.Has("live") && !doc.Flag("live") {
		p.Sky, p.SkyHour = new("own_hour"), new(doc.Number("hour", 10.5))
	}
	return p, nil
}

// readPreferences reads the person's settings row with qs; a person without one (a workspace older than the row) is told to
// open the app once, which writes it.
func readPreferences(ctx context.Context, qs *q.Queries, c Caller) (*pb.UserSettings, error) {
	row, err := qs.AssistantSettings(ctx, q.AssistantSettingsParams{WorkspaceID: pgUUID(c.WorkspaceID), UserID: pgUUID(c.UserID)})
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, &refusal{msg: "This account has no settings yet: ask the person to open todopia once."}
	}
	if err != nil {
		return nil, fmt.Errorf("settings: %w", err)
	}
	return entity.UserSettingsToPB(row)
}

func (t *toolset) getSettings(ctx context.Context, c Caller, _ struct{}) (SettingsOut, error) {
	row, err := readPreferences(ctx, t.q, c)
	if err != nil {
		return SettingsOut{}, fmt.Errorf("%s: %w", toolGetSettings, err)
	}
	r, err := lifeRecords(ctx, t.q, c, nil, lifeDocs)
	if err != nil {
		return SettingsOut{}, fmt.Errorf("%s: %w", toolGetSettings, err)
	}
	p, err := preferencesOf(row, r)
	if err != nil {
		return SettingsOut{}, fmt.Errorf("%s: %w", toolGetSettings, err)
	}
	return SettingsOut{Settings: p, Themes: themes, MoneyOpen: row.AssistantsMoney, JournalOpen: row.AssistantsJournal, OnlyByThePerson: elsewhere}, nil
}

func (t *toolset) updateSettings(ctx context.Context, c Caller, in UpdateSettingsIn) (UpdateSettingsOut, error) {
	summary, err := readSummary(in.Summary)
	if err != nil {
		return UpdateSettingsOut{}, err
	}
	if s := in.Settings; s.Name != nil || s.Currency != nil || s.Sky != nil || s.SkyHour != nil {
		if err := t.needAccess(ctx, c); err != nil { // these are records of the life pages
			return UpdateSettingsOut{}, err
		}
	}
	out := UpdateSettingsOut{Notes: []string{}}
	var place *places.Place
	if p := in.Settings.WeatherPlace; p != nil && cleanText(*p) != "" {
		if place, err = t.findPlace(*p); err != nil {
			return UpdateSettingsOut{}, err
		}
		out.Notes = append(out.Notes, "The forecast is for "+placeText(*place)+".")
	}
	// No zone is needed here: this is where one is set.
	lc := lifeCall{tool: toolUpdateSettings, summary: summary, names: lifeDocs, w: writeContext{now: t.d.Now(), zone: readZone{Name: "UTC", Loc: time.UTC}}}
	var row *pb.UserSettings
	lc.read = func(ctx context.Context, qs *q.Queries) (err error) {
		row, err = readPreferences(ctx, qs, c)
		return err
	}
	w, id, failed, err := t.writeLife(ctx, c, lc, func(w *lifeWrite) error {
		next := proto.CloneOf(row)
		if err := setPreferences(next, w.Records, in.Settings, place); err != nil {
			return &refusal{msg: "Settings: " + strings.TrimSuffix(err.Error(), ".") + ". Nothing was changed."}
		}
		m, err := settingsMutation(c, row, next)
		if err != nil {
			return err
		}
		if m != nil {
			w.also("the settings", m)
		}
		row = next
		w.say("Changed the settings")
		return nil
	})
	if err != nil {
		return UpdateSettingsOut{}, err
	}
	if len(failed) > 0 {
		return UpdateSettingsOut{}, &refusal{msg: "Settings: " + failed[0].Reason}
	}
	if out.Settings, err = preferencesOf(row, w.Records); err != nil {
		return UpdateSettingsOut{}, fmt.Errorf("%s: %w", toolUpdateSettings, err)
	}
	if row.Weather > pb.WeatherMode_WEATHER_MODE_OFF && row.WeatherPlace == "" {
		out.Notes = append(out.Notes, "The weather shows once it has a place: ask the person for their city.")
	}
	out.Summary = w.summary
	out.ActionID, out.Undo = actionText(id)
	return out, nil
}

// settingsMutation is the UPDATE of what differs between the person's rows before and next, nil when nothing does: of the
// fields an undo knows alone (actions.Groups), so that none is written it could not put back, and what assistants see is
// never among them. The row is checked as the engine will.
func settingsMutation(c Caller, before, next *pb.UserSettings) (*pb.Mutation, error) {
	patch, paths := actions.Changed(pb.EntityKind_ENTITY_KIND_USER_SETTINGS, before, next)
	if len(paths) == 0 {
		return nil, nil
	}
	s, err := entity.FromPBUserSettings(next)
	if err != nil {
		return nil, fmt.Errorf("settings: %w", err)
	}
	if e := settings.Validate(s, planner.OpUpdate, settings.Facts{Actor: c.UserID}); e != nil {
		return nil, &refusal{msg: "Settings: " + strings.TrimSuffix(e.Message, ".") + ". Nothing was changed."}
	}
	return &pb.Mutation{ClientMutId: uuid.Must(uuid.NewV7()).String(), Entity: pb.EntityKind_ENTITY_KIND_USER_SETTINGS, Id: before.Id, Op: pb.Op_OP_UPDATE,
		Patch: &pb.Mutation_UserSettings{UserSettings: patch.(*pb.UserSettings)}, Mask: &fieldmaskpb.FieldMask{Paths: paths}}, nil
}

// setPreferences writes what p gives into the row s and the life pages' documents.
func setPreferences(s *pb.UserSettings, r *life.Records, p Preferences, place *places.Place) error {
	var errs []error
	try := func(err error) { errs = append(errs, err) }
	flag := func(v *bool, to *bool, inverted bool) {
		if v != nil {
			*to = *v != inverted
		}
	}
	theme := func(what string, v *string, kind, none string, to *string) {
		if v == nil {
			return
		}
		id := strings.ToLower(strings.TrimSpace(*v))
		if id == none && none != "" {
			*to = ""
			return
		}
		if !slices.ContainsFunc(themes, func(x ThemeOut) bool { return x.ID == id && (kind == "" || x.Kind == kind) }) {
			try(fmt.Errorf("no %s is called “%s” (get_settings lists the themes)", what, clip(*v)))
			return
		}
		*to = id
	}
	theme("theme", p.Theme, "", "system", &s.Theme)
	theme("light theme", p.LightTheme, "light", "", &s.ThemeLight)
	theme("dark theme", p.DarkTheme, "dark", "", &s.ThemeDark)
	if p.Language != nil {
		l, err := choice("language", *p.Language, "auto", append([]string{"auto"}, languages...)...)
		try(err)
		if s.Language = l; l == "auto" {
			s.Language = ""
		}
	}
	if p.TimeZone != nil {
		z := strings.TrimSpace(*p.TimeZone)
		if _, ok := planner.LoadZone(z); !ok {
			try(fmt.Errorf("“%s” is not a time zone todopia knows: give an IANA name such as Europe/Berlin", clip(z)))
		}
		s.Timezone = z
	}
	if p.TimeFormat != nil {
		try(readWord("time_format", *p.TimeFormat, timeFormats, &s.TimeFormat))
	}
	if p.WeekStart != nil {
		d, err := choice("week_start", *p.WeekStart, "auto", append([]string{"auto"}, weekDays...)...)
		try(err)
		s.WeekStart = uint32(slices.Index(weekDays, d) + 1)
	}
	if p.DefaultDuration != nil {
		if d := *p.DefaultDuration; d < 5 || d > 1440 || d%5 != 0 {
			try(errors.New("default_duration_min is 5 to 1440, a multiple of 5"))
		} else {
			s.DefaultDurationMin = uint32(d)
		}
	}
	for _, d := range []struct {
		in   *[]ReminderIn
		kind task.ScheduleKind
		to   *[]*pb.Reminder
	}{{p.DefaultTimedReminders, task.ScheduleTimed, &s.DefaultRemindersTimed}, {p.DefaultAllDayReminders, task.ScheduleAllDay, &s.DefaultRemindersAllDay}} {
		if d.in == nil {
			continue
		}
		list, err := readReminders(*d.in, d.kind)
		try(err)
		*d.to = entity.RemindersToPB(list)
	}
	if p.Motto != nil {
		s.Motto = strings.Join(strings.Fields(cleanText(*p.Motto)), " ")
		if utf8.RuneCountInString(s.Motto) > 120 {
			try(errors.New("the motto is at most 120 characters"))
		}
	}
	flag(p.MottoShown, &s.MottoHidden, true)
	if p.SideMenu != nil { // never chosen reads as off, so off is said too (ADR 0111)
		s.LifePages = pb.LifePages_LIFE_PAGES_OFF
		if *p.SideMenu {
			s.LifePages = pb.LifePages_LIFE_PAGES_ON
		}
	}
	flag(p.Celebrations, &s.CelebrationsOff, true)
	flag(p.TitleCase, &s.TitleCase, false)
	flag(p.CompletedShown, &s.HideCompleted, true)
	flag(p.CompletedSubtasksShown, &s.HideCompletedSubtasks, true)
	flag(p.NotesShown, &s.HideNotes, true)
	flag(p.WeekendsHighlighted, &s.HighlightWeekends, false)
	flag(p.StrongerGrid, &s.StrongerGrid, false)
	flag(p.NightHidden, &s.NightHidden, false)
	flag(p.Mascot, &s.MascotOff, true)
	flag(p.MascotSounds, &s.MascotSoundsOff, true)
	flag(p.TabNavigation, &s.TabNavigationOff, true)
	flag(p.WeeklyReport, &s.WeeklyReportOff, true)
	if p.Sound != nil {
		try(readWord("completion_sound", *p.Sound, soundWords, &s.CompletionSound))
	}
	if p.DayProgress != nil {
		v, err := choice("day_progress", *p.DayProgress, "every_day", "every_day", "today")
		try(err)
		s.DayProgressTodayOnly = v == "today"
	}
	for _, n := range []struct {
		what string
		in   *string
		to   *int32
	}{{"night_start", p.NightStart, &s.NightStartMin}, {"night_end", p.NightEnd, &s.NightEndMin}} {
		if n.in == nil {
			continue
		}
		m, ok := clockMinute(strings.TrimSpace(*n.in))
		if !ok || m%15 != 0 {
			try(fmt.Errorf("%s is a time of day on a quarter of an hour, as 23:30", n.what))
		}
		*n.to = int32(m)
	}
	if p.Weather != nil {
		try(readWord("weather", *p.Weather, skyModes, &s.Weather))
	}
	if p.WeatherPlace != nil {
		if s.WeatherPlace, s.WeatherLat, s.WeatherLon = "", 0, 0; place != nil {
			s.WeatherPlace, s.WeatherLat, s.WeatherLon = storedPlace(*place), place.Lat, place.Lon
		}
	}
	if p.Temperature != nil {
		try(readWord("temperature_unit", *p.Temperature, degreeWords, &s.TemperatureUnit))
	}
	if p.MascotLighting != nil {
		try(readWord("mascot_lighting", *p.MascotLighting, lightWords, &s.MascotLighting))
	}
	if p.AppIcon != nil {
		try(readWord("app_icon", *p.AppIcon, iconWords, &s.AppIcon))
	}
	if p.Cursor != nil {
		try(readWord("cursor", *p.Cursor, cursorWords, &s.CursorSize))
	}
	if p.DeleteKey != nil {
		v, err := choice("delete_key", *p.DeleteKey, "plain", "plain", "mod")
		try(err)
		s.DeleteNeedsMod = v == "mod"
	}
	try(setLifePreferences(r, p))
	for _, err := range errs {
		if err != nil {
			return err
		}
	}
	return nil
}

// setLifePreferences writes the name, the currency and Today's sky (web/src/lib/life/preferences.ts).
func setLifePreferences(r *life.Records, p Preferences) error {
	doc := func(key string) life.Object {
		o := life.Object{}
		maps.Copy(o, r.Get(life.Doc, key))
		return o
	}
	if p.Name != nil {
		name := strings.Join(strings.Fields(cleanText(*p.Name)), " ")
		if utf8.RuneCountInString(name) > 60 {
			return errors.New("the name is at most 60 characters")
		}
		o := doc("profile")
		if o.Text("name", "") != name {
			o.Set("name", name)
			r.Put(life.Doc, "profile", o)
		}
	}
	if p.Currency == nil && p.Sky == nil && p.SkyHour == nil {
		return nil
	}
	o := doc("settings")
	if p.Currency != nil {
		c, err := readCurrency(*p.Currency, "")
		if err != nil {
			return err
		}
		if c == "" {
			return errors.New("say which currency, as EUR")
		}
		o.Set("currency", c)
	}
	sky := ""
	if p.Sky != nil {
		var err error
		if sky, err = choice("sky", *p.Sky, "", "outside", "own_hour"); err != nil {
			return err
		}
	}
	if p.SkyHour != nil {
		if h := *p.SkyHour; math.IsNaN(h) || h < 5 || h > 24 {
			return errors.New("sky_hour is 5 to 24")
		}
		if sky == "outside" {
			return errors.New("sky_hour is for sky own_hour")
		}
		o.Set("hour", *p.SkyHour)
		sky = "own_hour"
	}
	if sky != "" {
		if !life.IsCurrency(o.Text("currency", "")) { // a document without one means dollars to the pages
			return errors.New("todopia does not know the person's currency yet: ask them and give currency too")
		}
		o.Set("live", sky == "outside")
	}
	r.Put(life.Doc, "settings", o)
	return nil
}

var errNoPlaces error = &refusal{msg: "todopia cannot look up cities right now: try again later."}

// findPlace is the best known city of that name.
func (t *toolset) findPlace(name string) (*places.Place, error) {
	if t.d.Places == nil {
		return nil, errNoPlaces
	}
	idx, err := t.d.Places()
	if err != nil || idx == nil {
		t.d.Log.Error("assistants: places", "error", err)
		return nil, errNoPlaces
	}
	city, _, _ := strings.Cut(name, ",") // the index knows cities by their name alone
	found := idx.Search(strings.ToLower(strings.Join(strings.Fields(city), " ")), 20)
	if len(found) == 0 {
		return nil, &refusal{msg: fmt.Sprintf("No city is called “%s”: ask the person for the nearest larger one.", clip(name))}
	}
	// “Paris, United States”: the first whose region or country is what was said after the comma.
	if _, rest, ok := strings.Cut(name, ","); ok {
		want := places.Fold(strings.TrimSpace(rest))
		for _, p := range found {
			if want == places.Fold(p.Country) || want == places.Fold(p.Region) {
				return &p, nil
			}
		}
	}
	return &found[0], nil
}

// storedPlace is the name the app keeps of a city (WeatherSection.svelte storedName).
func storedPlace(p places.Place) string {
	if p.Country == "" {
		return p.Name
	}
	return p.Name + ", " + p.Country
}

// placeText is a city as people write it, Paris, Île-de-France, France.
func placeText(p places.Place) string {
	parts := []string{p.Name, p.Region, p.Country}
	parts = slices.DeleteFunc(parts, func(s string) bool { return s == "" })
	return strings.Join(slices.Compact(parts), ", ")
}
