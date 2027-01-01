//go:build integration

package engine_test

import (
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"google.golang.org/protobuf/proto"

	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

const kindSettings = pb.EntityKind_ENTITY_KIND_USER_SETTINGS

// settings returns the workspace's settings row as bootstrap delivers it.
func (e *env) settings() *pb.UserSettings {
	e.t.Helper()
	snap, err := e.eng.Bootstrap(e.ctx, e.ws)
	if err != nil {
		e.t.Fatal(err)
	}
	if len(snap.UserSettings) != 1 {
		e.t.Fatalf("bootstrap settings rows: %v", snap.UserSettings)
	}
	return snap.UserSettings[0]
}

func settingsMut(id string, op pb.Op, patch *pb.UserSettings, paths ...string) *pb.Mutation {
	m := &pb.Mutation{ClientMutId: uuid.NewString(), Entity: kindSettings, Id: id, Op: op, Mask: mask(paths...)}
	if patch != nil {
		m.Patch = &pb.Mutation_UserSettings{UserSettings: patch}
	}
	return m
}

func TestBootstrapIncludesSettings(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	s := e.settings()
	if s.WorkspaceId != e.ws.String() || s.UserId != e.user.String() || s.WeekStart != 0 ||
		s.TimeFormat != pb.TimeFormat_TIME_FORMAT_UNSPECIFIED || s.DefaultDurationMin != 60 || s.TitleCase || !s.HideCompleted || s.HighlightWeekends || s.CelebrationsOff || s.DayProgressTodayOnly || s.Motto != "" || s.MottoHidden || s.HideNotes || s.HideCompletedSubtasks || s.Theme != "" || s.ThemeLight != "" || s.ThemeDark != "" ||
		s.CompletionSound != pb.CompletionSound_COMPLETION_SOUND_BUBBLE || s.CursorSize != pb.CursorSize_CURSOR_SIZE_MEDIUM || s.SidebarCovers != pb.SidebarCovers_SIDEBAR_COVERS_PHOTO || s.AppIcon != pb.AppIcon_APP_ICON_PLASTIC || s.NightHidden || s.NightStartMin != 1380 || s.NightEndMin != 420 {
		t.Fatalf("settings: %v", s)
	}
	// The row of another workspace never shows.
	e2 := newEnv(t)
	if e2.settings().Id == s.Id {
		t.Fatal("two workspaces share a settings row")
	}
	// The snapshot's row equals the provisioning change's post-image.
	if prov := e.changes(1)[0].GetUserSettings(); !proto.Equal(prov, s) {
		t.Fatalf("snapshot %v != provisioning change %v", s, prov)
	}
}

func TestSettingsUpdateMasked(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	before := e.settings()
	e.clk.set(e.clk.now().Add(time.Hour))

	m := settingsMut(before.Id, pb.Op_OP_UPDATE, &pb.UserSettings{WeekStart: 1, TimeFormat: pb.TimeFormat_TIME_FORMAT_H24, DefaultDurationMin: 30},
		"week_start")
	s := ackID(t, e.apply(m)[0])
	if s != provisioned+1 {
		t.Fatalf("ack = %d", s)
	}
	ch := e.changes(provisioned)
	if len(ch) != 1 || ch[0].Entity != kindSettings || ch[0].Op != pb.Op_OP_UPDATE || ch[0].ClientMutId != m.ClientMutId || ch[0].EntityId != before.Id {
		t.Fatalf("change: %v", ch)
	}
	got := ch[0].GetUserSettings()
	want := proto.Clone(before).(*pb.UserSettings)
	want.WeekStart = 1 // only the masked field moved
	want.UpdatedAt = got.UpdatedAt
	if !proto.Equal(got, want) || got.UpdatedAt.AsTime() != e.clk.now() {
		t.Fatalf("post-image %v, want %v (updated_at %v)", got, want, e.clk.now())
	}
	if !proto.Equal(e.settings(), got) {
		t.Fatalf("bootstrap row %v != change %v", e.settings(), got)
	}
	e.pub.mu.Lock()
	defer e.pub.mu.Unlock()
	if len(e.pub.got) != 1 || e.pub.got[0][0].Entity != kindSettings {
		t.Fatalf("published: %v", e.pub.got)
	}
}

// Updates of different fields both win; of one field the later arrival (spec M3a §3.5).
func TestSettingsConcurrentEdits(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	id := e.settings().Id
	a := settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{TimeFormat: pb.TimeFormat_TIME_FORMAT_H12}, "time_format")
	b := settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{DefaultDurationMin: 25}, "default_duration_min")
	c := settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{DefaultDurationMin: 45}, "default_duration_min")
	for _, r := range e.apply(a, b, c) {
		ackID(t, r)
	}
	s := e.settings()
	if s.TimeFormat != pb.TimeFormat_TIME_FORMAT_H12 || s.DefaultDurationMin != 45 {
		t.Fatalf("settings: %v", s)
	}
}

// title_case is a plain boolean preference: it can be switched on and off again by a masked
// UPDATE, and an unmasked title_case in the patch does not touch the stored value.
func TestSettingsTitleCase(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	id := e.settings().Id
	on := settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{TitleCase: true}, "title_case")
	ackID(t, e.apply(on)[0])
	if s := e.settings(); !s.TitleCase || s.WeekStart != 0 || s.DefaultDurationMin != 60 {
		t.Fatalf("after on: %v", s)
	}
	// A patch carrying title_case = false but masking only week_start leaves title_case on.
	other := settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{WeekStart: 2, TitleCase: false}, "week_start")
	ackID(t, e.apply(other)[0])
	if s := e.settings(); !s.TitleCase || s.WeekStart != 2 {
		t.Fatalf("unmasked: %v", s)
	}
	off := settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{TitleCase: false}, "title_case")
	ackID(t, e.apply(off)[0])
	if s := e.settings(); s.TitleCase {
		t.Fatalf("after off: %v", s)
	}
}

// hide_completed is a plain boolean preference like title_case: a masked UPDATE switches it on and
// off, and an unmasked hide_completed in the patch does not touch the stored value.
func TestSettingsHideCompleted(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	id := e.settings().Id
	on := settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{HideCompleted: true}, "hide_completed")
	ackID(t, e.apply(on)[0])
	if s := e.settings(); !s.HideCompleted || s.TitleCase || s.DefaultDurationMin != 60 {
		t.Fatalf("after on: %v", s)
	}
	other := settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{TitleCase: true, HideCompleted: false}, "title_case")
	ackID(t, e.apply(other)[0])
	if s := e.settings(); !s.HideCompleted || !s.TitleCase {
		t.Fatalf("unmasked: %v", s)
	}
	off := settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{HideCompleted: false}, "hide_completed")
	ackID(t, e.apply(off)[0])
	if s := e.settings(); s.HideCompleted {
		t.Fatalf("after off: %v", s)
	}
}

// highlight_weekends (UX polish 2) is a plain boolean preference like hide_completed: a masked UPDATE
// switches it on and off, and an unmasked highlight_weekends in the patch does not touch the stored value.
func TestSettingsHighlightWeekends(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	id := e.settings().Id
	on := settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{HighlightWeekends: true}, "highlight_weekends")
	ackID(t, e.apply(on)[0])
	if s := e.settings(); !s.HighlightWeekends || !s.HideCompleted || s.DefaultDurationMin != 60 {
		t.Fatalf("after on: %v", s)
	}
	other := settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{TitleCase: true, HighlightWeekends: false}, "title_case")
	ackID(t, e.apply(other)[0])
	if s := e.settings(); !s.HighlightWeekends || !s.TitleCase {
		t.Fatalf("unmasked: %v", s)
	}
	off := settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{HighlightWeekends: false}, "highlight_weekends")
	ackID(t, e.apply(off)[0])
	if s := e.settings(); s.HighlightWeekends {
		t.Fatalf("after off: %v", s)
	}
}

// celebrations_off (UX polish 2) is a plain boolean preference like highlight_weekends: a masked UPDATE
// switches it on and off, and an unmasked celebrations_off in the patch does not touch the stored value.
func TestSettingsCelebrationsOff(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	id := e.settings().Id
	on := settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{CelebrationsOff: true}, "celebrations_off")
	ackID(t, e.apply(on)[0])
	if s := e.settings(); !s.CelebrationsOff || s.HighlightWeekends || s.DefaultDurationMin != 60 {
		t.Fatalf("after on: %v", s)
	}
	other := settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{TitleCase: true, CelebrationsOff: false}, "title_case")
	ackID(t, e.apply(other)[0])
	if s := e.settings(); !s.CelebrationsOff || !s.TitleCase {
		t.Fatalf("unmasked: %v", s)
	}
	off := settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{CelebrationsOff: false}, "celebrations_off")
	ackID(t, e.apply(off)[0])
	if s := e.settings(); s.CelebrationsOff {
		t.Fatalf("after off: %v", s)
	}
}

// day_progress_today_only (UX polish 3) is a plain boolean preference like celebrations_off: a masked UPDATE
// switches it on and off, and an unmasked day_progress_today_only in the patch does not touch the stored value.
func TestSettingsDayProgressTodayOnly(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	id := e.settings().Id
	on := settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{DayProgressTodayOnly: true}, "day_progress_today_only")
	ackID(t, e.apply(on)[0])
	if s := e.settings(); !s.DayProgressTodayOnly || s.CelebrationsOff || s.DefaultDurationMin != 60 {
		t.Fatalf("after on: %v", s)
	}
	other := settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{TitleCase: true, DayProgressTodayOnly: false}, "title_case")
	ackID(t, e.apply(other)[0])
	if s := e.settings(); !s.DayProgressTodayOnly || !s.TitleCase {
		t.Fatalf("unmasked: %v", s)
	}
	off := settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{DayProgressTodayOnly: false}, "day_progress_today_only")
	ackID(t, e.apply(off)[0])
	if s := e.settings(); s.DayProgressTodayOnly {
		t.Fatalf("after off: %v", s)
	}
}

// motto (2026-11-20) is a string preference: a masked UPDATE persists and rides the delta, an unmasked
// motto in the patch does not touch it, and the server refuses more than 120 characters or a second line,
// leaving the stored value as it was.
func TestSettingsMotto(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	id := e.settings().Id
	set := settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{Motto: "not to win, but not to lose"}, "motto")
	ackID(t, e.apply(set)[0])
	if s := e.settings(); s.Motto != "not to win, but not to lose" {
		t.Fatalf("after set: %v", s)
	}
	other := settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{TitleCase: true, Motto: "x"}, "title_case")
	ackID(t, e.apply(other)[0])
	if s := e.settings(); s.Motto != "not to win, but not to lose" || !s.TitleCase {
		t.Fatalf("unmasked: %v", s)
	}
	for _, bad := range []string{strings.Repeat("é", 121), "one\ntwo"} {
		wantReject(t, e.apply(settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{Motto: bad}, "motto"))[0], pb.RejectCode_REJECT_CODE_INVALID)
	}
	if s := e.settings(); s.Motto != "not to win, but not to lose" {
		t.Fatalf("after rejects: %v", s)
	}
}

// completion_sound is an enum preference: a new workspace's row reads BUBBLE, a masked UPDATE to GLASS
// persists and rides the delta, an unmasked completion_sound in the patch does not touch it, and the
// server refuses UNSPECIFIED and values beyond OFF.
func TestSettingsCompletionSound(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	id := e.settings().Id
	glass := settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{CompletionSound: pb.CompletionSound_COMPLETION_SOUND_GLASS}, "completion_sound")
	seq := ackID(t, e.apply(glass)[0])
	if s := e.settings(); s.CompletionSound != pb.CompletionSound_COMPLETION_SOUND_GLASS || s.DefaultDurationMin != 60 {
		t.Fatalf("after glass: %v", s)
	}
	ch := e.changes(seq - 1)
	if len(ch) != 1 || ch[0].GetUserSettings().GetCompletionSound() != pb.CompletionSound_COMPLETION_SOUND_GLASS {
		t.Fatalf("delta: %v", ch)
	}
	other := settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{WeekStart: 2, CompletionSound: pb.CompletionSound_COMPLETION_SOUND_OFF}, "week_start")
	ackID(t, e.apply(other)[0])
	if s := e.settings(); s.CompletionSound != pb.CompletionSound_COMPLETION_SOUND_GLASS || s.WeekStart != 2 {
		t.Fatalf("unmasked: %v", s)
	}
	off := settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{CompletionSound: pb.CompletionSound_COMPLETION_SOUND_OFF}, "completion_sound")
	ackID(t, e.apply(off)[0])
	if s := e.settings(); s.CompletionSound != pb.CompletionSound_COMPLETION_SOUND_OFF {
		t.Fatalf("after off: %v", s)
	}
}

// cursor_size is an enum preference: a new workspace's row reads MEDIUM, a masked UPDATE to SMALL persists and
// rides the delta, an unmasked cursor_size in the patch does not touch it, and the server refuses UNSPECIFIED and
// values beyond BIG.
func TestSettingsCursorSize(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	id := e.settings().Id
	small := settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{CursorSize: pb.CursorSize_CURSOR_SIZE_SMALL}, "cursor_size")
	seq := ackID(t, e.apply(small)[0])
	if s := e.settings(); s.CursorSize != pb.CursorSize_CURSOR_SIZE_SMALL {
		t.Fatalf("after small: %v", s)
	}
	ch := e.changes(seq - 1)
	if len(ch) != 1 || ch[0].GetUserSettings().GetCursorSize() != pb.CursorSize_CURSOR_SIZE_SMALL {
		t.Fatalf("delta: %v", ch)
	}
	// Off: the system's pointer in every theme (migration 00055).
	ackID(t, e.apply(settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{CursorSize: pb.CursorSize_CURSOR_SIZE_OFF}, "cursor_size"))[0])
	if s := e.settings(); s.CursorSize != pb.CursorSize_CURSOR_SIZE_OFF {
		t.Fatalf("after off: %v", s)
	}
	ackID(t, e.apply(settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{CursorSize: pb.CursorSize_CURSOR_SIZE_SMALL}, "cursor_size"))[0])
	other := settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{WeekStart: 2, CursorSize: pb.CursorSize_CURSOR_SIZE_BIG}, "week_start")
	ackID(t, e.apply(other)[0])
	if s := e.settings(); s.CursorSize != pb.CursorSize_CURSOR_SIZE_SMALL || s.WeekStart != 2 {
		t.Fatalf("unmasked: %v", s)
	}
	for _, v := range []pb.CursorSize{pb.CursorSize_CURSOR_SIZE_UNSPECIFIED, pb.CursorSize(5)} {
		res := e.apply(settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{CursorSize: v}, "cursor_size"))
		if res[0].GetReject() == nil {
			t.Fatalf("cursor_size %d accepted", v)
		}
	}
	if s := e.settings(); s.CursorSize != pb.CursorSize_CURSOR_SIZE_SMALL {
		t.Fatalf("after rejects: %v", s)
	}
}

// The mascot's settings (app mascot spec): a new workspace's row reads on, sounds on, SOFT (owner 2026-11-30); masked UPDATEs persist
// and ride the delta, an unmasked field in the patch does not touch them, and mascot_lighting refuses UNSPECIFIED and
// values beyond SOFT.
func TestSettingsMascot(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	s0 := e.settings()
	if s0.MascotOff || s0.MascotSoundsOff || s0.MascotLighting != pb.MascotLighting_MASCOT_LIGHTING_SOFT {
		t.Fatalf("defaults: %v", s0)
	}
	id := s0.Id
	patch := &pb.UserSettings{MascotOff: true, MascotSoundsOff: true, MascotLighting: pb.MascotLighting_MASCOT_LIGHTING_CLASSIC}
	seq := ackID(t, e.apply(settingsMut(id, pb.Op_OP_UPDATE, patch, "mascot_off", "mascot_sounds_off", "mascot_lighting"))[0])
	if s := e.settings(); !s.MascotOff || !s.MascotSoundsOff || s.MascotLighting != pb.MascotLighting_MASCOT_LIGHTING_CLASSIC {
		t.Fatalf("after update: %v", s)
	}
	ch := e.changes(seq - 1)
	if len(ch) != 1 || !ch[0].GetUserSettings().GetMascotOff() || ch[0].GetUserSettings().GetMascotLighting() != pb.MascotLighting_MASCOT_LIGHTING_CLASSIC {
		t.Fatalf("delta: %v", ch)
	}
	other := settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{WeekStart: 2, MascotLighting: pb.MascotLighting_MASCOT_LIGHTING_SOFT}, "week_start")
	ackID(t, e.apply(other)[0])
	if s := e.settings(); s.MascotLighting != pb.MascotLighting_MASCOT_LIGHTING_CLASSIC || !s.MascotOff {
		t.Fatalf("unmasked: %v", s)
	}
	for _, v := range []pb.MascotLighting{pb.MascotLighting_MASCOT_LIGHTING_UNSPECIFIED, pb.MascotLighting(3)} {
		res := e.apply(settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{MascotLighting: v}, "mascot_lighting"))
		if res[0].GetReject() == nil {
			t.Fatalf("mascot_lighting %d accepted", v)
		}
	}
}

// onboarding_pending (onboarding spec §5): a new workspace's row reads true (a new account sees the welcome tour); a
// masked UPDATE to false persists and rides the delta, and an unmasked value does not touch it.
func TestSettingsOnboardingPending(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	s0 := e.settings()
	if !s0.OnboardingPending {
		t.Fatalf("defaults: a new account's row must be pending: %v", s0)
	}
	id := s0.Id
	seq := ackID(t, e.apply(settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{OnboardingPending: false}, "onboarding_pending"))[0])
	if s := e.settings(); s.OnboardingPending {
		t.Fatalf("after update: %v", s)
	}
	if ch := e.changes(seq - 1); len(ch) != 1 || ch[0].GetUserSettings().GetOnboardingPending() {
		t.Fatalf("delta: %v", ch)
	}
	ackID(t, e.apply(settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{WeekStart: 2, OnboardingPending: true}, "week_start"))[0])
	if s := e.settings(); s.OnboardingPending {
		t.Fatalf("unmasked: %v", s)
	}
}

// The weather settings (weather spec §6): a new workspace's row reads OFF, AUTO and no place; a masked UPDATE persists, the
// coordinates round to 2 decimals and ride the delta, an unmasked value does not touch them, and weather and
// temperature_unit refuse UNSPECIFIED and values beyond their last, a place needs coordinates in range and none needs none.
func TestSettingsWeather(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	s0 := e.settings()
	if s0.Weather != pb.WeatherMode_WEATHER_MODE_OFF || s0.TemperatureUnit != pb.TemperatureUnit_TEMPERATURE_UNIT_AUTO || s0.WeatherPlace != "" || s0.WeatherLat != 0 || s0.WeatherLon != 0 {
		t.Fatalf("defaults: %v", s0)
	}
	id := s0.Id
	patch := &pb.UserSettings{Weather: pb.WeatherMode_WEATHER_MODE_DAY, WeatherPlace: "Oslo, Norway", WeatherLat: 59.91347, WeatherLon: 10.75224, TemperatureUnit: pb.TemperatureUnit_TEMPERATURE_UNIT_CELSIUS}
	seq := ackID(t, e.apply(settingsMut(id, pb.Op_OP_UPDATE, patch, "weather", "weather_place", "weather_lat", "weather_lon", "temperature_unit"))[0])
	s := e.settings()
	if s.Weather != pb.WeatherMode_WEATHER_MODE_DAY || s.WeatherPlace != "Oslo, Norway" || s.WeatherLat != 59.91 || s.WeatherLon != 10.75 || s.TemperatureUnit != pb.TemperatureUnit_TEMPERATURE_UNIT_CELSIUS {
		t.Fatalf("after update: %v", s)
	}
	ch := e.changes(seq - 1)
	if len(ch) != 1 || ch[0].GetUserSettings().GetWeatherPlace() != "Oslo, Norway" || ch[0].GetUserSettings().GetWeatherLat() != 59.91 {
		t.Fatalf("delta: %v", ch)
	}
	ackID(t, e.apply(settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{WeekStart: 2, Weather: pb.WeatherMode_WEATHER_MODE_OFF}, "week_start"))[0])
	if s := e.settings(); s.Weather != pb.WeatherMode_WEATHER_MODE_DAY || s.WeatherPlace != "Oslo, Norway" {
		t.Fatalf("unmasked: %v", s)
	}
	for _, bad := range []struct {
		patch *pb.UserSettings
		paths []string
	}{
		{&pb.UserSettings{Weather: pb.WeatherMode_WEATHER_MODE_UNSPECIFIED}, []string{"weather"}},
		{&pb.UserSettings{Weather: pb.WeatherMode(4)}, []string{"weather"}},
		{&pb.UserSettings{TemperatureUnit: pb.TemperatureUnit_TEMPERATURE_UNIT_UNSPECIFIED}, []string{"temperature_unit"}},
		{&pb.UserSettings{TemperatureUnit: pb.TemperatureUnit(4)}, []string{"temperature_unit"}},
		{&pb.UserSettings{WeatherPlace: "Oslo\nNorway"}, []string{"weather_place"}},
		{&pb.UserSettings{WeatherPlace: "Oslo, Norway", WeatherLat: 91}, []string{"weather_lat"}},
		{&pb.UserSettings{WeatherPlace: ""}, []string{"weather_place"}}, // clears the name but keeps the coordinates
	} {
		if res := e.apply(settingsMut(id, pb.Op_OP_UPDATE, bad.patch, bad.paths...)); res[0].GetReject() == nil {
			t.Fatalf("%v %v accepted", bad.patch, bad.paths)
		}
	}
}

// sidebar_covers is an enum preference: a new workspace's row reads PHOTO, a masked UPDATE to THUMBNAIL
// persists and rides the delta and back, an unmasked value does not touch it, and the server refuses
// UNSPECIFIED and values beyond THUMBNAIL.
func TestSettingsSidebarCovers(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	id := e.settings().Id
	if s := e.settings(); s.SidebarCovers != pb.SidebarCovers_SIDEBAR_COVERS_PHOTO || s.AppIcon != pb.AppIcon_APP_ICON_PLASTIC {
		t.Fatalf("default: %v", s)
	}
	thumb := settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{SidebarCovers: pb.SidebarCovers_SIDEBAR_COVERS_THUMBNAIL}, "sidebar_covers")
	seq := ackID(t, e.apply(thumb)[0])
	if s := e.settings(); s.SidebarCovers != pb.SidebarCovers_SIDEBAR_COVERS_THUMBNAIL {
		t.Fatalf("after thumbnail: %v", s)
	}
	ch := e.changes(seq - 1)
	if len(ch) != 1 || ch[0].GetUserSettings().GetSidebarCovers() != pb.SidebarCovers_SIDEBAR_COVERS_THUMBNAIL {
		t.Fatalf("delta: %v", ch)
	}
	other := settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{WeekStart: 2, SidebarCovers: pb.SidebarCovers_SIDEBAR_COVERS_PHOTO}, "week_start")
	ackID(t, e.apply(other)[0])
	if s := e.settings(); s.SidebarCovers != pb.SidebarCovers_SIDEBAR_COVERS_THUMBNAIL || s.WeekStart != 2 {
		t.Fatalf("unmasked: %v", s)
	}
	for _, v := range []pb.SidebarCovers{pb.SidebarCovers_SIDEBAR_COVERS_UNSPECIFIED, pb.SidebarCovers(3)} {
		res := e.apply(settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{SidebarCovers: v}, "sidebar_covers"))
		if res[0].GetReject() == nil {
			t.Fatalf("sidebar_covers %d accepted", v)
		}
	}
	back := settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{SidebarCovers: pb.SidebarCovers_SIDEBAR_COVERS_PHOTO}, "sidebar_covers")
	ackID(t, e.apply(back)[0])
	if s := e.settings(); s.SidebarCovers != pb.SidebarCovers_SIDEBAR_COVERS_PHOTO || s.AppIcon != pb.AppIcon_APP_ICON_PLASTIC {
		t.Fatalf("after photo: %v", s)
	}
}

// app_icon is an enum preference (app icons spec 2026-11-29 §4): a new workspace's row reads PLASTIC, a masked
// UPDATE to REALISTIC persists and rides the delta, an unmasked value does not touch it, and the server refuses
// UNSPECIFIED and values beyond STANDARD.
func TestSettingsAppIcon(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	id := e.settings().Id
	if s := e.settings(); s.AppIcon != pb.AppIcon_APP_ICON_PLASTIC {
		t.Fatalf("default: %v", s)
	}
	realistic := settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{AppIcon: pb.AppIcon_APP_ICON_REALISTIC}, "app_icon")
	seq := ackID(t, e.apply(realistic)[0])
	if s := e.settings(); s.AppIcon != pb.AppIcon_APP_ICON_REALISTIC {
		t.Fatalf("after realistic: %v", s)
	}
	ch := e.changes(seq - 1)
	if len(ch) != 1 || ch[0].GetUserSettings().GetAppIcon() != pb.AppIcon_APP_ICON_REALISTIC {
		t.Fatalf("delta: %v", ch)
	}
	other := settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{WeekStart: 2, AppIcon: pb.AppIcon_APP_ICON_STANDARD}, "week_start")
	ackID(t, e.apply(other)[0])
	if s := e.settings(); s.AppIcon != pb.AppIcon_APP_ICON_REALISTIC || s.WeekStart != 2 {
		t.Fatalf("unmasked: %v", s)
	}
	for _, v := range []pb.AppIcon{pb.AppIcon_APP_ICON_UNSPECIFIED, pb.AppIcon(4)} {
		res := e.apply(settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{AppIcon: v}, "app_icon"))
		if res[0].GetReject() == nil {
			t.Fatalf("app_icon %d accepted", v)
		}
	}
	std := settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{AppIcon: pb.AppIcon_APP_ICON_STANDARD}, "app_icon")
	ackID(t, e.apply(std)[0])
	if s := e.settings(); s.AppIcon != pb.AppIcon_APP_ICON_STANDARD {
		t.Fatalf("after standard: %v", s)
	}
}

func TestSettingsRejects(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	before := e.settings()
	id := before.Id
	other := uuid.NewString()
	batch := uuid.NewString()

	cases := []struct {
		name string
		m    *pb.Mutation
		code pb.RejectCode
	}{
		{"create new id", settingsMut(other, pb.Op_OP_CREATE, &pb.UserSettings{WeekStart: 1}, "week_start"), pb.RejectCode_REJECT_CODE_INVALID},
		{"create existing id", settingsMut(id, pb.Op_OP_CREATE, &pb.UserSettings{WeekStart: 1}, "week_start"), pb.RejectCode_REJECT_CODE_INVALID},
		{"delete", &pb.Mutation{ClientMutId: uuid.NewString(), Entity: kindSettings, Id: id, Op: pb.Op_OP_DELETE, TrashBatchId: batch}, pb.RejectCode_REJECT_CODE_INVALID},
		{"restore", restoreMutS(id, batch), pb.RejectCode_REJECT_CODE_INVALID},
		{"purge", &pb.Mutation{ClientMutId: uuid.NewString(), Entity: kindSettings, Id: id, Op: pb.Op_OP_PURGE}, pb.RejectCode_REJECT_CODE_INVALID},
		{"update absent", settingsMut(other, pb.Op_OP_UPDATE, &pb.UserSettings{WeekStart: 1}, "week_start"), pb.RejectCode_REJECT_CODE_NOT_FOUND},
		{"week_start 8", settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{WeekStart: 8}, "week_start"), pb.RejectCode_REJECT_CODE_INVALID},
		{"week_start 256", settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{WeekStart: 256}, "week_start"), pb.RejectCode_REJECT_CODE_INVALID},
		{"time_format 3", settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{TimeFormat: 3}, "time_format"), pb.RejectCode_REJECT_CODE_INVALID},
		{"completion_sound unspecified", settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{}, "completion_sound"), pb.RejectCode_REJECT_CODE_INVALID},
		{"completion_sound 4", settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{CompletionSound: 4}, "completion_sound"), pb.RejectCode_REJECT_CODE_INVALID},
		{"completion_sound 300", settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{CompletionSound: 300}, "completion_sound"), pb.RejectCode_REJECT_CODE_INVALID},
		{"duration 7", settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{DefaultDurationMin: 7}, "default_duration_min"), pb.RejectCode_REJECT_CODE_INVALID},
		{"duration 1445", settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{DefaultDurationMin: 1445}, "default_duration_min"), pb.RejectCode_REJECT_CODE_INVALID},
		{"server-owned user_id", settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{UserId: uuid.NewString()}, "user_id"), pb.RejectCode_REJECT_CODE_INVALID},
		{"server-owned workspace_id", settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{WorkspaceId: uuid.NewString()}, "workspace_id"), pb.RejectCode_REJECT_CODE_INVALID},
		{"wrong patch kind", &pb.Mutation{ClientMutId: uuid.NewString(), Entity: kindSettings, Id: id, Op: pb.Op_OP_UPDATE, Mask: mask("name"),
			Patch: &pb.Mutation_Tag{Tag: &pb.Tag{Name: "x"}}}, pb.RejectCode_REJECT_CODE_INVALID},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) { wantReject(t, e.apply(tc.m)[0], tc.code) })
	}
	if n := len(e.changes(provisioned)); n != 0 {
		t.Fatalf("rejected mutations wrote %d changes", n)
	}
	if !proto.Equal(e.settings(), before) {
		t.Fatalf("settings changed: %v -> %v", before, e.settings())
	}
}

func restoreMutS(id, batch string) *pb.Mutation {
	return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: kindSettings, Id: id, Op: pb.Op_OP_RESTORE, TrashBatchId: batch}
}

// A row of another workspace is not found, and another member of the workspace cannot edit the
// owner's row: the engine puts the mutating user in the context for the codec (spec M3a §3.3).
func TestSettingsOwnership(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	own := e.settings()

	e2 := newEnv(t)
	wantReject(t, e.apply(settingsMut(e2.settings().Id, pb.Op_OP_UPDATE, &pb.UserSettings{WeekStart: 2}, "week_start"))[0],
		pb.RejectCode_REJECT_CODE_NOT_FOUND)

	// A second member of the workspace (the sharing seam; v1 has one).
	guest := newUser(t, e.qs)
	if err := e.qs.CreateMember(e.ctx, q.CreateMemberParams{WorkspaceID: pgu(e.ws), UserID: pgu(guest), Role: "owner"}); err != nil {
		t.Fatal(err)
	}
	res, err := e.eng.Apply(e.ctx, e.ws, guest, []*pb.Mutation{settingsMut(own.Id, pb.Op_OP_UPDATE, &pb.UserSettings{WeekStart: 2}, "week_start")})
	if err != nil {
		t.Fatal(err)
	}
	wantReject(t, res[0], pb.RejectCode_REJECT_CODE_FORBIDDEN)
	if !proto.Equal(e.settings(), own) || len(e.changes(provisioned)) != 0 {
		t.Fatal("the guest's rejected update changed the row")
	}
	// The owner still can.
	ackID(t, e.apply(settingsMut(own.Id, pb.Op_OP_UPDATE, &pb.UserSettings{WeekStart: 2}, "week_start"))[0])
}

func pbBefore(min uint32) *pb.Reminder {
	return &pb.Reminder{Kind: &pb.Reminder_BeforeMin{BeforeMin: min}}
}
func pbDay(days, minute uint32) *pb.Reminder {
	return &pb.Reminder{Kind: &pb.Reminder_Day{Day: &pb.DayReminder{DaysBefore: days, Minute: minute}}}
}

// The reminder clock and the default lists (M5c A4, A5) round-trip through
// Apply, the change log and the bootstrap, each path alone; a bad zone, a
// default of the wrong kind and an arm-less reminder are INVALID.
func TestSettingsReminders(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	before := e.settings()
	if before.Timezone != "" || before.DefaultRemindersTimed != nil || before.DefaultRemindersAllDay != nil {
		t.Fatalf("provisioned: %v", before)
	}
	want := proto.Clone(before).(*pb.UserSettings)
	patch := &pb.UserSettings{Timezone: "Europe/Berlin", DefaultRemindersTimed: []*pb.Reminder{pbBefore(30), pbBefore(15)},
		DefaultRemindersAllDay: []*pb.Reminder{pbDay(1, 540)}}
	for _, path := range []string{"timezone", "default_reminders_timed", "default_reminders_all_day"} {
		ackID(t, e.apply(settingsMut(before.Id, pb.Op_OP_UPDATE, patch, path))[0])
		ch := e.changes(0)
		got := ch[len(ch)-1].GetUserSettings()
		switch path {
		case "timezone":
			want.Timezone = "Europe/Berlin"
		case "default_reminders_timed":
			want.DefaultRemindersTimed = patch.DefaultRemindersTimed
		case "default_reminders_all_day":
			want.DefaultRemindersAllDay = patch.DefaultRemindersAllDay
		}
		want.UpdatedAt = got.UpdatedAt
		if !proto.Equal(got, want) {
			t.Fatalf("%s: post-image %v, want %v", path, got, want)
		}
		if !proto.Equal(e.settings(), got) {
			t.Fatalf("%s: bootstrap %v != change %v", path, e.settings(), got)
		}
	}
	// an empty list clears a default; "" clears the zone
	ackID(t, e.apply(settingsMut(before.Id, pb.Op_OP_UPDATE, &pb.UserSettings{}, "timezone", "default_reminders_timed"))[0])
	if s := e.settings(); s.Timezone != "" || s.DefaultRemindersTimed != nil || len(s.DefaultRemindersAllDay) != 1 {
		t.Fatalf("cleared: %v", s)
	}
	for name, m := range map[string]*pb.Mutation{
		"zone Local":        settingsMut(before.Id, pb.Op_OP_UPDATE, &pb.UserSettings{Timezone: "Local"}, "timezone"),
		"zone Mars/Olympus": settingsMut(before.Id, pb.Op_OP_UPDATE, &pb.UserSettings{Timezone: "Mars/Olympus"}, "timezone"),
		"wrong kind":        settingsMut(before.Id, pb.Op_OP_UPDATE, &pb.UserSettings{DefaultRemindersTimed: []*pb.Reminder{pbDay(0, 540)}}, "default_reminders_timed"),
		"six defaults": settingsMut(before.Id, pb.Op_OP_UPDATE, &pb.UserSettings{DefaultRemindersTimed: []*pb.Reminder{
			pbBefore(60), pbBefore(50), pbBefore(40), pbBefore(30), pbBefore(20), pbBefore(10)}}, "default_reminders_timed"),
		"arm-less": settingsMut(before.Id, pb.Op_OP_UPDATE, &pb.UserSettings{DefaultRemindersAllDay: []*pb.Reminder{{}}}, "default_reminders_all_day"),
	} {
		r := e.apply(m)[0]
		if r.GetReject().GetCode() != pb.RejectCode_REJECT_CODE_INVALID {
			t.Errorf("%s: %v, want INVALID", name, r)
		}
	}
}

// motto_hidden (top bar polish 2026-11-20) is a plain boolean preference beside the motto: a masked UPDATE
// hides and shows the line, the text stays, and an unmasked motto_hidden in the patch does not touch it.
func TestSettingsMottoHidden(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	id := e.settings().Id
	ackID(t, e.apply(settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{Motto: "keep going"}, "motto"))[0])
	ackID(t, e.apply(settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{MottoHidden: true}, "motto_hidden"))[0])
	if s := e.settings(); !s.MottoHidden || s.Motto != "keep going" {
		t.Fatalf("after hide: %v", s)
	}
	ackID(t, e.apply(settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{TitleCase: true, MottoHidden: false}, "title_case"))[0])
	if s := e.settings(); !s.MottoHidden || !s.TitleCase {
		t.Fatalf("unmasked: %v", s)
	}
	ackID(t, e.apply(settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{MottoHidden: false}, "motto_hidden"))[0])
	if s := e.settings(); s.MottoHidden || s.Motto != "keep going" {
		t.Fatalf("after show: %v", s)
	}
}

// done_keeps_date (retired the same day: no client reads it, a build that sends it still syncs) and delete_needs_mod
// (owner 2026-12-11) are plain booleans, off by default: a masked UPDATE sets and clears each, and one unmasked in the
// patch is not touched.
func TestSettingsDoneKeepsDateAndDeleteNeedsMod(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	id := e.settings().Id
	if s := e.settings(); s.DoneKeepsDate || s.DeleteNeedsMod {
		t.Fatalf("defaults: %v", s)
	}
	ackID(t, e.apply(settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{DoneKeepsDate: true, DeleteNeedsMod: true}, "done_keeps_date"))[0])
	if s := e.settings(); !s.DoneKeepsDate || s.DeleteNeedsMod {
		t.Fatalf("after keep: %v", s)
	}
	ackID(t, e.apply(settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{DeleteNeedsMod: true}, "delete_needs_mod"))[0])
	if s := e.settings(); !s.DoneKeepsDate || !s.DeleteNeedsMod {
		t.Fatalf("after mod: %v", s)
	}
	ackID(t, e.apply(settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{}, "done_keeps_date", "delete_needs_mod"))[0])
	if s := e.settings(); s.DoneKeepsDate || s.DeleteNeedsMod {
		t.Fatalf("after clear: %v", s)
	}
}

// weekly_report_off (retention e-mail spec) is a plain boolean preference, off by default: a masked UPDATE sets and
// clears it, and one unmasked in the patch is not touched.
func TestSettingsWeeklyReportOff(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	id := e.settings().Id
	if e.settings().WeeklyReportOff {
		t.Fatalf("default: %v", e.settings())
	}
	ackID(t, e.apply(settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{WeeklyReportOff: true, DeleteNeedsMod: true}, "weekly_report_off"))[0])
	if s := e.settings(); !s.WeeklyReportOff || s.DeleteNeedsMod {
		t.Fatalf("after off: %v", s)
	}
	ackID(t, e.apply(settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{}, "weekly_report_off"))[0])
	if e.settings().WeeklyReportOff {
		t.Fatalf("after clear: %v", e.settings())
	}
}

// stronger_grid (the calendar's clear grid lines) is a plain boolean display preference, off by default: a masked
// UPDATE sets and clears it, and one unmasked in the patch is not touched.
func TestSettingsStrongerGrid(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	id := e.settings().Id
	if e.settings().StrongerGrid {
		t.Fatalf("default: %v", e.settings())
	}
	ackID(t, e.apply(settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{StrongerGrid: true, DeleteNeedsMod: true}, "stronger_grid"))[0])
	if s := e.settings(); !s.StrongerGrid || s.DeleteNeedsMod {
		t.Fatalf("after on: %v", s)
	}
	ackID(t, e.apply(settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{}, "stronger_grid"))[0])
	if e.settings().StrongerGrid {
		t.Fatalf("after clear: %v", e.settings())
	}
}

// lifetime_offer_seen (the Lifetime offer shown once per account): false for a new account, a masked UPDATE sets it and
// rides the delta to the account's other devices, and an older client, which knows no such field, writes its own fields
// without losing it.
func TestSettingsLifetimeOfferSeen(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	s0 := e.settings()
	if s0.LifetimeOfferSeen {
		t.Fatalf("default: %v", s0)
	}
	seq := ackID(t, e.apply(settingsMut(s0.Id, pb.Op_OP_UPDATE, &pb.UserSettings{LifetimeOfferSeen: true, StrongerGrid: true}, "lifetime_offer_seen"))[0])
	if s := e.settings(); !s.LifetimeOfferSeen || s.StrongerGrid {
		t.Fatalf("after the offer: %v", s)
	}
	if ch := e.changes(seq - 1); len(ch) != 1 || !ch[0].GetUserSettings().GetLifetimeOfferSeen() {
		t.Fatalf("delta: %v", ch)
	}
	ackID(t, e.apply(settingsMut(s0.Id, pb.Op_OP_UPDATE, &pb.UserSettings{WeekStart: 2}, "week_start"))[0])
	if s := e.settings(); !s.LifetimeOfferSeen || s.WeekStart != 2 {
		t.Fatalf("after an older client's write: %v", s)
	}
}

// nav_hidden and language (the life pages' side menu, the interface's language): shown and the device's by default, each
// set and cleared by a masked UPDATE; a word that is no language code is refused.
func TestSettingsNavAndLanguage(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	s0 := e.settings()
	if s0.NavHidden || s0.Language != "" {
		t.Fatalf("default: %v", s0)
	}
	ackID(t, e.apply(settingsMut(s0.Id, pb.Op_OP_UPDATE, &pb.UserSettings{NavHidden: true, Language: "ru"}, "nav_hidden"))[0])
	if s := e.settings(); !s.NavHidden || s.Language != "" {
		t.Fatalf("after hiding the menu: %v", s)
	}
	seq := ackID(t, e.apply(settingsMut(s0.Id, pb.Op_OP_UPDATE, &pb.UserSettings{Language: "ru"}, "language"))[0])
	if s := e.settings(); !s.NavHidden || s.Language != "ru" {
		t.Fatalf("after the language: %v", s)
	}
	if ch := e.changes(seq - 1); len(ch) != 1 || ch[0].GetUserSettings().GetLanguage() != "ru" || !ch[0].GetUserSettings().GetNavHidden() {
		t.Fatalf("delta: %v", ch)
	}
	if r := e.apply(settingsMut(s0.Id, pb.Op_OP_UPDATE, &pb.UserSettings{Language: "Russian"}, "language"))[0]; r.GetReject().GetCode() != pb.RejectCode_REJECT_CODE_INVALID {
		t.Fatalf("a word for a language: %v", r)
	}
	ackID(t, e.apply(settingsMut(s0.Id, pb.Op_OP_UPDATE, &pb.UserSettings{}, "nav_hidden", "language"))[0])
	if s := e.settings(); s.NavHidden || s.Language != "" {
		t.Fatalf("after clear: %v", s)
	}
}

// assistants_money and assistants_journal (ADR 0101): both pages are closed to assistants on a new account; each is
// opened and closed by its own masked UPDATE.
func TestSettingsAssistantsPages(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	s0 := e.settings()
	if s0.AssistantsMoney || s0.AssistantsJournal {
		t.Fatalf("default: %v", s0)
	}
	ackID(t, e.apply(settingsMut(s0.Id, pb.Op_OP_UPDATE, &pb.UserSettings{AssistantsMoney: true, AssistantsJournal: true}, "assistants_money"))[0])
	if s := e.settings(); !s.AssistantsMoney || s.AssistantsJournal {
		t.Fatalf("after opening Money: %v", s)
	}
	ackID(t, e.apply(settingsMut(s0.Id, pb.Op_OP_UPDATE, &pb.UserSettings{AssistantsJournal: true}, "assistants_journal", "assistants_money"))[0])
	if s := e.settings(); s.AssistantsMoney || !s.AssistantsJournal {
		t.Fatalf("after closing Money and opening the Journal: %v", s)
	}
}

// tab_navigation_off (Tab held on the main screen) is a plain boolean keyboard preference, off by default: a masked
// UPDATE sets and clears it, and one unmasked in the patch is not touched.
func TestSettingsTabNavigation(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	id := e.settings().Id
	if e.settings().TabNavigationOff {
		t.Fatalf("default: %v", e.settings())
	}
	ackID(t, e.apply(settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{TabNavigationOff: true, StrongerGrid: true}, "tab_navigation_off"))[0])
	if s := e.settings(); !s.TabNavigationOff || s.StrongerGrid {
		t.Fatalf("after on: %v", s)
	}
	ackID(t, e.apply(settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{}, "tab_navigation_off"))[0])
	if e.settings().TabNavigationOff {
		t.Fatalf("after clear: %v", e.settings())
	}
}

// hide_completed_subtasks (owner 2026-11-24) is a plain boolean display preference, off by default: a masked UPDATE
// hides and shows the closed subtasks, and an unmasked one in the patch does not touch it.
func TestSettingsHideCompletedSubtasks(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	id := e.settings().Id
	ackID(t, e.apply(settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{HideCompletedSubtasks: true}, "hide_completed_subtasks"))[0])
	if s := e.settings(); !s.HideCompletedSubtasks {
		t.Fatalf("after hide: %v", s)
	}
	ackID(t, e.apply(settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{TitleCase: true, HideCompletedSubtasks: false}, "title_case"))[0])
	if s := e.settings(); !s.HideCompletedSubtasks || !s.TitleCase {
		t.Fatalf("unmasked: %v", s)
	}
	ackID(t, e.apply(settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{HideCompletedSubtasks: false}, "hide_completed_subtasks"))[0])
	if s := e.settings(); s.HideCompletedSubtasks {
		t.Fatalf("after show: %v", s)
	}
}

// hide_notes (notes 2026-11-21) is a plain boolean display preference: a masked UPDATE hides and shows the
// notes, and an unmasked hide_notes in the patch does not touch it.
func TestSettingsHideNotes(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	id := e.settings().Id
	ackID(t, e.apply(settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{HideNotes: true}, "hide_notes"))[0])
	if s := e.settings(); !s.HideNotes {
		t.Fatalf("after hide: %v", s)
	}
	ackID(t, e.apply(settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{TitleCase: true, HideNotes: false}, "title_case"))[0])
	if s := e.settings(); !s.HideNotes || !s.TitleCase {
		t.Fatalf("unmasked: %v", s)
	}
	ackID(t, e.apply(settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{HideNotes: false}, "hide_notes"))[0])
	if s := e.settings(); s.HideNotes {
		t.Fatalf("after show: %v", s)
	}
}

// The theme (themes spec): three plain strings; a masked UPDATE sets one, an unmasked one in the patch does not
// touch it, and a value of the wrong shape is rejected (the server knows no catalog: any well-formed id passes).
func TestSettingsTheme(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	id := e.settings().Id
	ackID(t, e.apply(settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{Theme: "dark", ThemeLight: "paper", ThemeDark: "midnight"}, "theme", "theme_light", "theme_dark"))[0])
	if s := e.settings(); s.Theme != "dark" || s.ThemeLight != "paper" || s.ThemeDark != "midnight" {
		t.Fatalf("after set: %v", s)
	}
	ackID(t, e.apply(settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{TitleCase: true, Theme: ""}, "title_case"))[0])
	if s := e.settings(); s.Theme != "dark" || !s.TitleCase {
		t.Fatalf("unmasked: %v", s)
	}
	ackID(t, e.apply(settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{Theme: ""}, "theme"))[0])
	if s := e.settings(); s.Theme != "" || s.ThemeLight != "paper" {
		t.Fatalf("back to Match system: %v", s)
	}
	wantReject(t, e.apply(settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{ThemeDark: "Mid Night"}, "theme_dark"))[0], pb.RejectCode_REJECT_CODE_INVALID)
}

// The night hours (hide-the-night spec §4): a new workspace's row reads off, 23:00-07:00; a masked UPDATE persists and
// rides the delta; an unmasked value does not touch it; a range that breaks the rule is refused, also when only one
// of start / end is in the mask (the merged row is validated).
func TestSettingsNight(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	id := e.settings().Id
	if s := e.settings(); s.NightHidden || s.NightStartMin != 1380 || s.NightEndMin != 420 {
		t.Fatalf("default: %v", s)
	}
	set := settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{NightHidden: true, NightStartMin: 60, NightEndMin: 420}, "night_hidden", "night_start_min", "night_end_min")
	seq := ackID(t, e.apply(set)[0])
	if s := e.settings(); !s.NightHidden || s.NightStartMin != 60 || s.NightEndMin != 420 {
		t.Fatalf("after set: %v", s)
	}
	ch := e.changes(seq - 1)
	if len(ch) != 1 || !ch[0].GetUserSettings().GetNightHidden() || ch[0].GetUserSettings().GetNightStartMin() != 60 {
		t.Fatalf("delta: %v", ch)
	}
	// start alone moves only start.
	ackID(t, e.apply(settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{NightStartMin: 0}, "night_start_min"))[0])
	if s := e.settings(); s.NightStartMin != 0 || s.NightEndMin != 420 || !s.NightHidden {
		t.Fatalf("start alone: %v", s)
	}
	// unmasked values do not touch it.
	ackID(t, e.apply(settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{WeekStart: 2, NightStartMin: 900, NightEndMin: 915, NightHidden: false}, "week_start"))[0])
	if s := e.settings(); s.NightStartMin != 0 || s.NightEndMin != 420 || !s.NightHidden || s.WeekStart != 2 {
		t.Fatalf("unmasked: %v", s)
	}
	for name, m := range map[string]*pb.UserSettings{
		"start == end (end alone)": {NightEndMin: 0},
		"a single mask over 18 h":  {NightEndMin: 1095},
		"not a multiple of 15":     {NightEndMin: 421},
		"out of range":             {NightEndMin: 1440},
	} {
		path := "night_end_min"
		if res := e.apply(settingsMut(id, pb.Op_OP_UPDATE, m, path)); res[0].GetReject() == nil {
			t.Fatalf("%s accepted", name)
		}
	}
	if res := e.apply(settingsMut(id, pb.Op_OP_UPDATE, &pb.UserSettings{NightStartMin: 420}, "night_start_min")); res[0].GetReject() == nil {
		t.Fatal("start 420 against the stored end 420 accepted")
	}
}
