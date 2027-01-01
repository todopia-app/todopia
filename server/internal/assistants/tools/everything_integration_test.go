//go:build integration

package tools_test

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"

	"todopia/server/internal/platform/blob"
	"todopia/server/internal/platform/metno"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/platform/places"
	"todopia/server/internal/platform/unsplash"
)

// What the tools do beside tasks, lists, tags and the life pages (ADR 0103): the settings, what is gone for good, covers, files,
// connected calendars, orders, the numbers of a goal. Each change is undone as the others are.

// cities is the real index, loaded once.
var cities = sync.OnceValues(places.Load)

// fairWeather is a clear day, then rain.
type fairWeather struct{}

func (fairWeather) Forecast(context.Context, float64, float64) (metno.Forecast, error) {
	var f metno.Forecast
	for h := range 48 {
		s := metno.Step{At: time.Date(2026, 12, 12, 22+h, 0, 0, 0, time.UTC), TempC: float64(h % 24), Sky: metno.SkyClear, Hours: 1}
		if h >= 24 {
			s.Sky, s.PrecipMM = metno.SkyRain, 0.5
		}
		f.Steps = append(f.Steps, s)
	}
	return f, nil
}

// fakeCovers is Unsplash with photos of any id but "missing-pic".
type fakeCovers struct {
	mu    sync.Mutex
	asked []string
	used  []string
}

func coverPhoto(id string) unsplash.Photo {
	return unsplash.Photo{ID: id, Raw: "https://images.unsplash.com/photo-" + id + "?ixid=x", Color: "#c98a5a", Alt: "a lake", AuthorName: "Ana", AuthorUsername: "ana", DownloadLocation: "loc-" + id}
}

func (*fakeCovers) Configured() bool { return true }
func (f *fakeCovers) Search(_ context.Context, q string, _ int) (unsplash.Page, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.asked = append(f.asked, q)
	return unsplash.Page{Photos: []unsplash.Photo{coverPhoto("Dwu85P9SOIk")}, TotalPages: 1}, nil
}
func (*fakeCovers) Photo(_ context.Context, id string) (unsplash.Photo, error) {
	if id == "missing-pic" {
		return unsplash.Photo{}, unsplash.ErrNoPhoto
	}
	return coverPhoto(id), nil
}
func (f *fakeCovers) Track(_ context.Context, loc string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.used = append(f.used, loc)
	return nil
}

// memory is an object store.
type memory struct {
	mu      sync.Mutex
	objects map[string][]byte
}

func (m *memory) Put(_ context.Context, key, _ string, body []byte) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.objects == nil {
		m.objects = map[string][]byte{}
	}
	m.objects[key] = bytes.Clone(body)
	return nil
}
func (m *memory) Get(_ context.Context, key string) (io.ReadCloser, int64, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	b, ok := m.objects[key]
	if !ok {
		return nil, 0, blob.ErrNotFound
	}
	return io.NopCloser(bytes.NewReader(b)), int64(len(b)), nil
}

type fileAnswer struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Type  string `json:"type"`
	Bytes int64  `json:"bytes"`
}

type changesAnswer struct {
	Changes []struct {
		ActionID  string   `json:"action_id"`
		Assistant string   `json:"assistant"`
		Summary   string   `json:"summary"`
		Titles    []string `json:"titles"`
		When      string   `json:"when"`
		Undone    bool     `json:"undone"`
		Final     bool     `json:"final"`
	} `json:"changes"`
}

type settingsAnswer struct {
	ActionID string         `json:"action_id"`
	Summary  string         `json:"summary"`
	Settings map[string]any `json:"settings"`
	Notes    []string       `json:"notes"`
}

func (e *env) wantSettings(when string, got map[string]any, want map[string]any) {
	e.t.Helper()
	for name, v := range want {
		if fmt.Sprint(got[name]) != fmt.Sprint(v) {
			e.t.Errorf("%s: %s is %v, want %v", when, name, got[name], v)
		}
	}
}

func TestSettingsAreChangedAndUndone(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	cs := e.connect(a.token, "")
	var before settingsAnswer
	e.read(cs, "get_settings", nil, &before)
	e.wantSettings("a new account", before.Settings, obj{"theme": "system", "light_theme": "light", "dark_theme": "dark", "language": "auto", "week_start": "auto",
		"time_format": "24h", "default_duration_min": 60, "celebrations": true, "completion_sound": "bubble", "side_menu_shown": true, "weather": "off", "sky": "outside",
		"cursor": "medium", "night_start": "23:00", "day_progress": "every_day", "delete_key": "plain", "weekly_report": true, "currency": nil, "completed_shown": false})

	all := obj{"theme": "forest", "light_theme": "paper", "dark_theme": "oled", "language": "ru", "time_zone": "Europe/Berlin", "time_format": "12h", "week_start": "Sunday",
		"default_duration_min": 45, "default_reminders_timed": []obj{{"minutes_before": 60}}, "default_reminders_all_day": []obj{{"days_before": 1, "at": "18:30"}},
		"motto": "One thing\nat a time", "motto_shown": false, "side_menu_shown": false, "celebrations": false, "completion_sound": "glass", "title_case": true,
		"completed_shown": true, "completed_subtasks_shown": false, "notes_shown": false, "weekends_highlighted": true, "stronger_grid": true, "day_progress": "today",
		"night_hidden": true, "night_start": "22:15", "night_end": "6:00", "weather": "hours", "weather_place": "Paris, France", "temperature_unit": "f", "mascot_shown": false,
		"mascot_sounds": false, "mascot_lighting": "classic", "app_icon": "realistic", "cursor": "off", "delete_key": "mod", "tab_navigation": false, "weekly_report": false,
		"name": "Dima", "currency": "eur", "sky_hour": 20.5}
	var after settingsAnswer
	e.read(cs, "update_settings", obj{"settings": all}, &after)
	want := maps(all, obj{"week_start": "sunday", "motto": "One thing at a time", "night_end": "06:00", "currency": "EUR", "sky": "own_hour",
		"default_reminders_timed": []any{obj{"minutes_before": 60}}, "default_reminders_all_day": []any{obj{"at": "18:30", "days_before": 1}}})
	e.wantSettings("changed", after.Settings, want)
	if after.Summary != "Changed the settings" || len(after.Notes) != 1 || !strings.Contains(after.Notes[0], "Paris") {
		t.Fatalf("answer %+v", after)
	}
	if after.Settings["weather_place"] != "Paris, France" {
		t.Fatalf("place %v", after.Settings["weather_place"])
	}

	// The person picks another theme since: that stays, the rest goes back.
	e.settings(a, &pb.UserSettings{Theme: "mint"}, "theme")
	if out := e.undoChange(cs, after.ActionID); out.Kept != 1 {
		t.Fatalf("undo %+v", out)
	}
	var back settingsAnswer
	e.read(cs, "get_settings", nil, &back)
	e.wantSettings("undone", back.Settings, maps(before.Settings, obj{"theme": "mint"}))
}

// What assistants may see is the person's alone: no field of the tool names it, and no undo of a change of the settings moves it.
func TestSettingsNeverOpenADoor(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	cs := e.connect(a.token, "")
	for _, field := range []string{"assistants_money", "assistants_journal", "money_open", "onboarding_pending", "lifetime_offer_seen"} {
		if res := e.call(cs, "update_settings", obj{"settings": obj{field: true}}); !res.IsError {
			t.Fatalf("%s was taken: %s", field, text(res))
		}
	}
	var out settingsAnswer
	e.read(cs, "update_settings", obj{"settings": obj{"theme": "oled"}}, &out)
	e.settings(a, &pb.UserSettings{AssistantsMoney: true}, "assistants_money")
	e.undoChange(cs, out.ActionID)
	var got struct {
		Money   bool                `json:"money_open"`
		Journal bool                `json:"journal_open"`
		Only    []map[string]string `json:"only_by_the_person"`
	}
	e.read(cs, "get_settings", nil, &got)
	if !got.Money || got.Journal || len(got.Only) < 6 {
		t.Fatalf("settings %+v", got)
	}
}

// Without access the settings stay the person's to change, as in the app; what the push would refuse beside them is refused with
// all of it, before anything is stored.
func TestSettingsWithoutAccess(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	cs := e.connect(a.token, "")
	id := e.create(cs, []map[string]any{{"title": "Trip"}}).Done[0].ID
	e.expire(a)
	var out settingsAnswer
	if e.read(cs, "update_settings", obj{"settings": obj{"theme": "mint"}}, &out); out.Settings["theme"] != "mint" {
		t.Fatalf("a setting %+v", out)
	}
	for tool, args := range map[string]obj{"update_settings": {"settings": obj{"theme": "oled", "currency": "EUR"}},
		"manage_goals": {"create": []obj{{"title": "Run", "pinned": true}}}, "manage_attachments": {"task": id, "add": []obj{{"text": "x"}}}} {
		if got := e.refusal(cs, tool, args); !strings.Contains(got, "changes are paused") {
			t.Errorf("%s: %q", tool, got)
		}
	}
	var now settingsAnswer
	if e.read(cs, "get_settings", nil, &now); now.Settings["theme"] != "mint" || len(e.files.objects) != 0 {
		t.Fatalf("after the refusals: %v, %d files", now.Settings["theme"], len(e.files.objects))
	}
}

func TestSettingsRefusals(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	cs := e.connect(a.token, "")
	pushes := e.pushes()
	for _, c := range []struct {
		in   obj
		want string
	}{
		{obj{"theme": "barbie"}, "no theme is called"}, {obj{"light_theme": "oled"}, "no light theme"}, {obj{"language": "tlh"}, "language must be"},
		{obj{"time_zone": "Mars/Base"}, "not a time zone"}, {obj{"default_duration_min": 7}, "multiple of 5"}, {obj{"motto": strings.Repeat("a", 121)}, "120"},
		{obj{"night_start": "22:10"}, "quarter"}, {obj{"night_start": "08:00", "night_end": "07:00"}, "night"}, {obj{"week_start": "today"}, "week_start"},
		{obj{"currency": "BTC"}, "currency"}, {obj{"sky": "outside"}, "currency"}, {obj{"sky_hour": 3}, "5 to 24"}, {obj{"weather_place": "Xqzzy"}, "No city"},
		{obj{"default_reminders_timed": []obj{{"days_before": 1}}}, "reminders"}, {obj{"completion_sound": ""}, "must be one of"},
	} {
		if got := e.refusal(cs, "update_settings", obj{"settings": c.in}); !strings.Contains(got, c.want) {
			t.Errorf("%v: %q, want %q in it", c.in, got, c.want)
		}
	}
	var same settingsAnswer
	e.read(cs, "update_settings", obj{"settings": obj{"time_format": "24h"}}, &same)
	if same.Summary != "Nothing was changed" && same.ActionID == "" {
		t.Errorf("a value it has: %+v", same)
	}
	if n := e.count(`SELECT count(*) FROM life_record WHERE workspace_id = $1`, a.ws); n != 0 || e.pushes() < pushes {
		t.Errorf("%d records after refusals", n)
	}
}

func TestDeleteForever(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	cs := e.connect(a.token, "")
	made := e.create(cs, []map[string]any{{"title": "Old"}, {"title": "Older"}, {"title": "Kept"}})
	goal := e.change(cs, "manage_goals", obj{"create": []obj{{"title": "Run", "target": 10}}}).Done[0].ID
	trashed := e.change(cs, "move_to_trash", obj{"tasks": []string{made.Done[0].ID, made.Done[1].ID}, "goals": []string{"Run"}})
	if trashed.Done[2].Kind != "goal" || trashed.Summary != "Moved 3 items to Trash" {
		t.Fatalf("trashed %+v", trashed)
	}
	old := trashed.Done[0].Batch
	for _, c := range []struct {
		in   obj
		want string
	}{{obj{"batches": []string{old}, "confirm": false}, "Nothing was deleted"}, {obj{"confirm": true}, "Say what to delete"},
		{obj{"batches": []string{old}, "empty_trash": true, "confirm": true}, "Say what to delete"}, {obj{"batches": []string{old, uuid.NewString()}, "confirm": true}, "Batch 2"}} {
		if got := e.refusal(cs, "delete_forever", c.in); !strings.Contains(got, c.want) {
			t.Errorf("%v: %q", c.in, got)
		}
	}
	if n := e.count(`SELECT count(*) FROM task WHERE workspace_id = $1`, a.ws); n != 3 {
		t.Fatalf("%d tasks after refusals", n)
	}
	out := e.change(cs, "delete_forever", obj{"batches": []string{old}, "confirm": true})
	if out.Summary != "Deleted 1 item for good" || e.count(`SELECT count(*) FROM task WHERE workspace_id = $1`, a.ws) != 2 {
		t.Fatalf("one batch: %+v", out)
	}
	if out = e.change(cs, "delete_forever", obj{"empty_trash": true, "confirm": true}); out.Summary != "Emptied Trash: 2 items deleted for good" {
		t.Fatalf("the rest: %+v", out)
	}
	if e.count(`SELECT count(*) FROM task WHERE workspace_id = $1`, a.ws) != 1 || e.count(`SELECT count(*) FROM goal WHERE id = $1`, uuid.MustParse(goal)) != 0 {
		t.Fatal("want only Kept left")
	}
	// The person sees what was deleted, and that it is for good.
	var got changesAnswer
	e.read(cs, "get_changes", nil, &got)
	last := got.Changes[0]
	if !last.Final || !slices.Contains(last.Titles, "Older") || !slices.Contains(last.Titles, "Run") {
		t.Fatalf("the change %+v", last)
	}
	if got := e.refusal(cs, "undo_change", obj{"action": last.ActionID}); got != "That change deleted for good: it cannot be undone." {
		t.Fatalf("undo: %q", got)
	}
	if out = e.change(cs, "delete_forever", obj{"empty_trash": true, "confirm": true}); out.Summary != "Trash is empty already" {
		t.Fatalf("an empty Trash: %+v", out)
	}
}

// A change that touched a closed page is in no list of changes.
func TestChangesOfAClosedPageAreLeftOut(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a, cs := e.person()
	e.accounts(cs, obj{"name": "Wallet", "kind": "cash", "currency": "EUR", "balance": 100})
	e.money(cs, "manage_money", obj{"rates": []obj{{"from": "USD", "to": "MDL", "rate": 18}}})
	e.call(cs, "write_journal", obj{"text": "A quiet day"})
	e.change(cs, "manage_goals", obj{"create": []obj{{"title": "Run"}}})
	var got changesAnswer
	e.read(cs, "get_changes", nil, &got)
	if len(got.Changes) != 4 {
		t.Fatalf("open: %+v", got.Changes)
	}
	e.settings(a, &pb.UserSettings{}, "assistants_money", "assistants_journal")
	e.read(cs, "get_changes", nil, &got)
	if len(got.Changes) != 1 || got.Changes[0].Summary != "Created 1 goal" {
		t.Fatalf("closed: %+v", got.Changes)
	}
}

func TestCovers(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	cs := e.connect(a.token, "")
	id := e.create(cs, []map[string]any{{"title": "Trip"}}).Done[0].ID
	var found struct {
		Photos []struct{ Photo, Author, Preview string }
	}
	e.read(cs, "find_cover_photos", obj{"query": "  Mountain   Lake "}, &found)
	if len(found.Photos) != 1 || found.Photos[0].Author != "Ana" || !strings.Contains(found.Photos[0].Preview, "w=400") || e.photos.asked[0] != "mountain lake" {
		t.Fatalf("photos %+v, asked %v", found, e.photos.asked)
	}
	cover := func() string {
		var s string
		if err := e.pool.QueryRow(e.ctx, `SELECT coalesce(cover::text, '') FROM task WHERE id = $1`, uuid.MustParse(id)).Scan(&s); err != nil {
			t.Fatal(err)
		}
		return s
	}
	// By the page's link, its id the last 11 characters; the list by id.
	set := e.change(cs, "set_covers", obj{"covers": []obj{{"task": id, "photo": "https://unsplash.com/photos/a-lake-Dwu85P9SOIk", "focus_y": 20},
		{"list": "Inbox", "photo": "abcdefghijk"}}})
	if len(set.Done) != 2 || !strings.Contains(cover(), "Dwu85P9SOIk") || !strings.Contains(cover(), `"focus_y": 20`) {
		t.Fatalf("set %+v, cover %s", set, cover())
	}
	for range 100 { // told after the answer
		e.photos.mu.Lock()
		n := len(e.photos.used)
		e.photos.mu.Unlock()
		if n == 2 {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	if e.photos.mu.Lock(); len(e.photos.used) != 2 {
		t.Errorf("Unsplash was told of %v", e.photos.used)
	}
	e.photos.mu.Unlock()
	e.change(cs, "set_covers", obj{"covers": []obj{{"task": id, "focus_x": 10}}})
	removed := e.change(cs, "set_covers", obj{"covers": []obj{{"task": id, "remove": true}}})
	if !strings.Contains(cover(), "NONE") {
		t.Fatalf("removed under a list's cover: %s, want it hidden", cover())
	}
	e.undoChange(cs, removed.ActionID)
	if !strings.Contains(cover(), `"focus_x": 10`) {
		t.Fatalf("undone: %s", cover())
	}
	if e.change(cs, "set_covers", obj{"covers": []obj{{"task": id, "use_list_cover": true}}}); cover() != "" {
		t.Fatalf("its list's: %s", cover())
	}
	for _, c := range []struct {
		in   obj
		want string
	}{{obj{"task": id, "photo": "https://example.com/a.jpg"}, "photo of Unsplash"}, {obj{"task": id, "photo": "missing-pic"}, "no such photo is on Unsplash"},
		{obj{"task": id, "focus_x": 5}, "no cover of its own"}, {obj{"photo": "abcdefghijk"}, "a task or a list"}, {obj{"task": uuid.NewString(), "remove": true}, "no task"}} {
		if got := e.refusal(cs, "set_covers", obj{"covers": []obj{c.in}}); !strings.Contains(got, c.want) {
			t.Errorf("%v: %q, want %q", c.in, got, c.want)
		}
	}
}

func TestAttachments(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	cs := e.connect(a.token, "")
	web := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/big.bin" {
			_, _ = w.Write(make([]byte, 10<<20+1))
			return
		}
		if r.URL.Path != "/list.csv" {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		w.Header().Set("Content-Type", "text/csv")
		_, _ = io.WriteString(w, "a,b\n1,2\n")
	}))
	t.Cleanup(web.Close)
	id := e.create(cs, []map[string]any{{"title": "Trip", "description": "Pack well."}}).Done[0].ID
	png := "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
	var out struct {
		ActionID string       `json:"action_id"`
		Summary  string       `json:"summary"`
		Files    []fileAnswer `json:"files"`
		Notes    []string     `json:"notes"`
	}
	e.read(cs, "manage_attachments", obj{"task": id, "add": []obj{{"name": "notes [v1].md", "text": "# Notes\nпривет"}, {"url": web.URL + "/list.csv"},
		{"name": "dot.png", "data_base64": png}, {"url": web.URL + "/gone"}}}, &out)
	if out.Summary != "Attached 3 files" || len(out.Files) != 3 || len(out.Notes) != 1 || !strings.HasPrefix(out.Notes[0], "File 4 was not attached") {
		t.Fatalf("added %+v", out)
	}
	md := e.stored(id).DescriptionMD
	if !strings.HasPrefix(md, "Pack well.\n\n[notes \\[v1\\].md](att:") || !strings.Contains(md, "![dot.png](att:") {
		t.Fatalf("description %q", md)
	}
	if n := e.count(`SELECT count(*) FROM attachment WHERE workspace_id = $1 AND upload_state = 'ready' AND referenced`, a.ws); n != 3 {
		t.Fatalf("%d files ready and shown, want 3", n)
	}
	if out.Files[2].Type != "image/png" || e.count(`SELECT width FROM attachment WHERE id = $1`, uuid.MustParse(out.Files[2].ID)) != 1 {
		t.Fatalf("the picture %+v", out.Files[2])
	}
	var read struct {
		Text string `json:"text"`
		Next int    `json:"next"`
	}
	if e.read(cs, "read_attachment", obj{"id": out.Files[0].ID}, &read); read.Text != "# Notes\nпривет" || read.Next != 0 {
		t.Fatalf("read %+v", read)
	}
	if got := e.refusal(cs, "read_attachment", obj{"id": out.Files[2].ID}); !strings.Contains(got, "only text files") {
		t.Fatalf("a picture: %q", got)
	}
	b := e.account()
	if got := e.refusal(e.connect(b.token, ""), "read_attachment", obj{"id": out.Files[0].ID}); !strings.Contains(got, "No attached file") {
		t.Fatalf("another account: %q", got)
	}

	var less struct {
		ActionID string       `json:"action_id"`
		Files    []fileAnswer `json:"files"`
	}
	e.read(cs, "manage_attachments", obj{"task": id, "remove": []string{out.Files[1].ID}}, &less)
	if len(less.Files) != 2 || strings.Contains(e.stored(id).DescriptionMD, "list.csv") {
		t.Fatalf("taken off %+v: %q", less, e.stored(id).DescriptionMD)
	}
	e.undoChange(cs, less.ActionID)
	if got := e.stored(id).DescriptionMD; got != md {
		t.Fatalf("undone %q", got)
	}
	e.undoChange(cs, out.ActionID)
	if got := e.stored(id).DescriptionMD; got != "Pack well." || e.count(`SELECT count(*) FROM attachment WHERE workspace_id = $1 AND referenced`, a.ws) != 0 {
		t.Fatalf("both undone %q", got)
	}
	for _, c := range []struct {
		in   obj
		want string
	}{{obj{"task": id}, "Say which file"}, {obj{"task": id, "add": []obj{{"name": "x"}}}, "give one of"}, {obj{"task": id, "remove": []string{uuid.NewString()}}, "no file with that id"},
		{obj{"task": uuid.NewString(), "add": []obj{{"text": "x"}}}, "No task"}} {
		if got := e.refusal(cs, "manage_attachments", c.in); !strings.Contains(got, c.want) {
			t.Errorf("%v: %q", c.in, got)
		}
	}
	out.ActionID, out.Notes = "", nil
	e.read(cs, "manage_attachments", obj{"task": id, "add": []obj{{"url": web.URL + "/big.bin"}}}, &out)
	if out.ActionID != "" || len(out.Notes) != 1 || !strings.Contains(out.Notes[0], "10 MB") {
		t.Fatalf("too big: %+v", out)
	}
}

// Of connected calendars an assistant learns nothing it was not told: no answer and no record of a change names one.
func TestConnectedCalendarsAreChangedUnseen(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	cs := e.connect(a.token, "")
	if got := e.refusal(cs, "update_calendars", obj{"calendars": []obj{{"calendar": "Work", "shown": false}}}); !strings.Contains(got, "no connected calendar") {
		t.Fatalf("none: %q", got)
	}
	work, secret := e.calendar(a, "Work", false), e.calendar(a, "Dr. Novak", false)
	hidden := func(id uuid.UUID) bool {
		return e.count(`SELECT count(*) FROM external_calendar WHERE id = $1 AND hidden`, id) == 1
	}
	out := e.change(cs, "update_calendars", obj{"calendars": []obj{{"calendar": "work", "only": true, "color": "red"}}})
	if hidden(work) || !hidden(secret) || e.count(`SELECT count(*) FROM external_calendar WHERE id = $1 AND color = 'red'`, work) != 1 {
		t.Fatal("want only Work shown, in red")
	}
	for _, args := range []obj{{"calendars": []obj{{"calendar": "Home", "shown": false}}}, {"calendars": []obj{{"calendar": "Work", "name": "Job"}}}} {
		if got := e.refusal(cs, "update_calendars", args); strings.Contains(got, "Novak") {
			t.Fatalf("a refusal names another calendar: %q", got)
		}
	}
	var got changesAnswer
	e.read(cs, "get_changes", nil, &got)
	if got.Changes[0].Summary != "Changed 2 connected calendars" || len(got.Changes[0].Titles) != 0 {
		t.Fatalf("the change %+v", got.Changes[0])
	}
	e.undoChange(cs, out.ActionID)
	if hidden(work) || hidden(secret) || e.count(`SELECT count(*) FROM external_calendar WHERE id = $1 AND color = 'red'`, work) != 0 {
		t.Fatal("want both back")
	}
}

func TestWeather(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	cs := e.connect(a.token, "")
	if got := e.refusal(cs, "get_weather", nil); !strings.Contains(got, "does not know the person's city") {
		t.Fatalf("no place: %q", got)
	}
	var out struct {
		Place string
		Days  []struct {
			Date, Sky string
			Max       float64 `json:"max_c"`
			Rain      float64 `json:"rain_mm"`
		}
	}
	e.read(cs, "get_weather", obj{"place": "Chisinau"}, &out)
	if len(out.Days) != 2 || out.Days[0].Date != "2026-12-13" || out.Days[0].Sky != "clear" || out.Days[1].Sky != "rain" || out.Days[1].Rain != 12 || out.Days[0].Max != 23 {
		t.Fatalf("weather %+v", out)
	}
	var s settingsAnswer
	e.read(cs, "update_settings", obj{"settings": obj{"weather_place": "Oslo"}}, &s)
	if e.read(cs, "get_weather", nil, &out); out.Place != "Oslo, Norway" {
		t.Fatalf("their own place %q", out.Place)
	}
}

func TestTasksStandWhereTheyArePut(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	cs := e.connect(a.token, "")
	e.change(cs, "manage_lists", obj{"create": []obj{{"name": "Work"}}})
	made := e.create(cs, []map[string]any{{"title": "A"}, {"title": "B"}, {"title": "C"}, {"title": "W", "list": "Work"}, {"title": "P"}, {"title": "S", "parent": ""}})
	id := map[string]string{}
	for _, d := range made.Done {
		id[d.Title] = d.ID
	}
	order := func(list string) string {
		var s string
		if err := e.pool.QueryRow(e.ctx, `SELECT string_agg(t.title, '' ORDER BY t.sort_key, t.id) FROM task t JOIN list l ON l.id = t.list_id
			WHERE t.workspace_id = $1 AND l.name = $2 AND t.parent_task_id IS NULL AND t.deleted_at IS NULL`, a.ws, list).Scan(&s); err != nil {
			t.Fatal(err)
		}
		return s
	}
	first := e.update(cs, []map[string]any{{"id": id["C"], "before": id["A"]}})
	if got := order("Inbox"); got != "CABPS" {
		t.Fatalf("C before A: %s", got)
	}
	e.update(cs, []map[string]any{{"id": id["W"], "after": id["A"]}, {"id": id["S"], "before": id["W"]}}) // from another list, and beside one just moved
	if got := order("Inbox"); got != "CASWBP" {
		t.Fatalf("W and S: %s", got)
	}
	e.undoChange(cs, first.ActionID)
	if got := order("Inbox"); got != "ASWBCP" && got != "ASWBPC" {
		t.Fatalf("undone: %s", got)
	}
	// Two devices gave two tasks one key: the set gets new ones.
	e.pool.Exec(e.ctx, `UPDATE task SET sort_key = 'm' WHERE id = ANY($1)`, []uuid.UUID{uuid.MustParse(id["A"]), uuid.MustParse(id["B"]), uuid.MustParse(id["W"])}) //nolint:errcheck // checked by the order below
	e.update(cs, []map[string]any{{"id": id["P"], "after": id["A"]}})
	if got := order("Inbox"); !strings.Contains(got, "AP") {
		t.Fatalf("P after A among equal keys: %s", got)
	}
	// Under a parent.
	e.update(cs, []map[string]any{{"id": id["S"], "parent": id["P"]}, {"id": id["B"], "before": id["S"]}})
	if b := e.stored(id["B"]); b.ParentTaskID == nil || b.ParentTaskID.String() != id["P"] || b.SortKey >= e.stored(id["S"]).SortKey {
		t.Fatalf("B %+v", b)
	}
	for _, c := range []struct {
		in   obj
		want string
	}{{obj{"id": id["P"], "before": id["P"]}, "beside itself"}, {obj{"id": id["P"], "after": id["S"]}, "under itself"}, {obj{"id": id["A"], "before": id["C"], "after": id["C"]}, "not both"},
		{obj{"id": id["A"], "before": uuid.NewString()}, "no task"}} {
		if got := e.refusal(cs, "update_tasks", obj{"tasks": []obj{c.in}}); !strings.Contains(got, c.want) {
			t.Errorf("%v: %q", c.in, got)
		}
	}
}

func TestSkipAndPin(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	cs := e.connect(a.token, "")
	made := e.create(cs, []map[string]any{{"title": "Gym", "schedule": obj{"date": "2026-12-14"}, "repeat": obj{"rule": "FREQ=DAILY"}}, {"title": "Idea", "status": "note"}, {"title": "Once"}})
	gym, idea, once := made.Done[0].ID, made.Done[1].ID, made.Done[2].ID
	e.update(cs, []map[string]any{{"id": gym, "skip": true, "occurrence": "2026-12-16"}})
	skipped := e.update(cs, []map[string]any{{"id": gym, "skip": true}}) // the current one
	days := func() []string {
		var out []string
		for _, d := range e.agenda(cs, obj{"from": "2026-12-14", "to": "2026-12-20"}).Days {
			if slices.ContainsFunc(d.Tasks, func(x taskAnswer) bool { return x.Title == "Gym" }) {
				out = append(out, d.Date[8:])
			}
		}
		return out
	}
	if got := days(); !slices.Equal(got, []string{"15", "17", "18", "19", "20"}) {
		t.Fatalf("after two skips %v", got)
	}
	e.undoChange(cs, skipped.ActionID)
	e.update(cs, []map[string]any{{"id": gym, "skip": true, "occurrence": "2026-12-18", "scope": "following"}})
	if got := days(); !slices.Equal(got, []string{"14", "15", "17"}) {
		t.Fatalf("ended before the 18th %v", got)
	}
	for _, c := range []struct {
		in   obj
		want string
	}{{obj{"id": once, "skip": true}, "repeating task"}, {obj{"id": gym, "skip": true, "scope": "all"}, "move_to_trash"}, {obj{"id": gym, "skip": true, "title": "X"}, "goes alone"},
		{obj{"id": once, "pinned": true}, "only a note"}} {
		if got := e.refusal(cs, "update_tasks", obj{"tasks": []obj{c.in}}); !strings.Contains(got, c.want) {
			t.Errorf("%v: %q", c.in, got)
		}
	}
	pinned := e.update(cs, []map[string]any{{"id": idea, "pinned": true}, {"id": once, "status": "note", "pinned": true}})
	if !e.stored(idea).Pinned || !e.stored(once).Pinned {
		t.Fatal("want both notes pinned")
	}
	if e.undoChange(cs, pinned.ActionID); e.stored(idea).Pinned || e.stored(once).Pinned {
		t.Fatal("want neither pinned")
	}
}

func TestGoalsNumbersOrderAndPins(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	cs := e.connect(a.token, "")
	type goals struct {
		Goals []struct {
			ID, Title string
			Current   float64
			Pinned    bool
			StartDate string `json:"start_date"`
			Log       []struct {
				ID, Date string
				Value    float64
			}
		}
	}
	get := func(name string) goals {
		var g goals
		e.read(cs, "get_goals", obj{"goal": name}, &g)
		return g
	}
	made := e.change(cs, "manage_goals", obj{"create": []obj{{"title": "Weigh 70", "start": 80, "target": 70, "pinned": true}, {"title": "Studio", "steps": []string{"One", "Two", "Three"}},
		{"title": "Read"}}, "log": []obj{{"goal": "Weigh 70", "value": 78.456}}})
	if made.Summary != "Created 3 goals and logged 1 number" {
		t.Fatalf("made %+v", made)
	}
	w := get("weigh 70").Goals
	if len(w) != 1 || w[0].Current != 78.46 || !w[0].Pinned || len(w[0].Log) != 1 || w[0].Log[0].Date != "2026-12-13" {
		t.Fatalf("weight %+v", w)
	}
	// A day has one number; an earlier day needs an earlier start.
	e.change(cs, "manage_goals", obj{"log": []obj{{"goal": "Weigh 70", "value": 77}}})
	if got := e.refusal(cs, "manage_goals", obj{"log": []obj{{"goal": "Weigh 70", "value": 79, "date": "2026-12-01"}}}); !strings.Contains(got, "starts on 2026-12-13") {
		t.Fatalf("before its start: %q", got)
	}
	past := e.change(cs, "manage_goals", obj{"update": []obj{{"goal": "Weigh 70", "start_date": "2026-12-01"}}, "log": []obj{{"goal": "Weigh 70", "value": 79, "date": "2026-12-02"}}})
	g := get("Weigh 70").Goals[0]
	if g.Current != 77 || len(g.Log) != 2 || g.StartDate != "2026-12-01" {
		t.Fatalf("with a past number %+v", g)
	}
	mended := e.change(cs, "manage_goals", obj{"logged": []obj{{"id": g.Log[0].ID, "value": 76}, {"id": g.Log[1].ID, "remove": true}}})
	if g = get("Weigh 70").Goals[0]; g.Current != 76 || len(g.Log) != 1 {
		t.Fatalf("mended %+v", g)
	}
	if out := e.undoChange(cs, mended.ActionID); out.Summary != "Undone." {
		t.Fatalf("undo %+v", out)
	}
	if g = get("Weigh 70").Goals[0]; g.Current != 77 || len(g.Log) != 2 || g.Log[1].Value != 79 {
		t.Fatalf("undone %+v", g)
	}
	// A number the person changed since stays.
	e.apply(a, &pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_GOAL_CHECKIN, Id: g.Log[1].ID, Op: pb.Op_OP_UPDATE, Mask: mask("value"),
		Patch: &pb.Mutation_GoalCheckin{GoalCheckin: &pb.GoalCheckin{Value: 81}}})
	if got := e.refusal(cs, "undo_change", obj{"action": past.ActionID}); !strings.Contains(got, "“Weigh 70” no longer fits") { // it is before the later start
		t.Fatalf("a number changed since: %q", got)
	}
	if got := e.refusal(cs, "manage_goals", obj{"log": []obj{{"goal": "Studio", "value": 1}}}); !strings.Contains(got, "measured by its steps") {
		t.Fatalf("by steps: %q", got)
	}

	// Order, pins and steps.
	titles := func() string {
		var all goals
		e.read(cs, "get_goals", nil, &all)
		var s []string
		for _, g := range all.Goals {
			s = append(s, g.Title[:1])
		}
		return strings.Join(s, "")
	}
	e.change(cs, "manage_goals", obj{"create": []obj{{"title": "X", "pinned": true}, {"title": "Y", "pinned": true}}, "update": []obj{{"goal": "Read", "before": "Weigh 70"}}})
	if got := titles(); got != "RWSXY" {
		t.Fatalf("order %s", got)
	}
	if got := e.refusal(cs, "manage_goals", obj{"update": []obj{{"goal": "Read", "pinned": true}}}); !strings.Contains(got, "holds 3 goals") {
		t.Fatalf("a fourth pin: %q", got)
	}
	swapped := e.change(cs, "manage_goals", obj{"update": []obj{{"goal": "X", "pinned": false}, {"goal": "Read", "pinned": true}}})
	if !get("Read").Goals[0].Pinned || get("X").Goals[0].Pinned {
		t.Fatal("want Read pinned for X")
	}
	if e.undoChange(cs, swapped.ActionID); get("Read").Goals[0].Pinned || !get("X").Goals[0].Pinned {
		t.Fatal("want X pinned again")
	}
	steps := func() []string {
		rows, err := e.pool.Query(e.ctx, `SELECT id::text FROM task WHERE workspace_id = $1 AND goal_id IS NOT NULL ORDER BY goal_sort_key COLLATE "C", sort_key`, a.ws)
		if err != nil {
			t.Fatal(err)
		}
		defer rows.Close()
		var out []string
		for rows.Next() {
			var s string
			if err := rows.Scan(&s); err != nil {
				t.Fatal(err)
			}
			out = append(out, s)
		}
		return out
	}
	s := steps()
	want := []string{s[2], s[0], s[1]}
	e.change(cs, "manage_goals", obj{"update": []obj{{"goal": "Studio", "steps_order": want}}})
	if got := steps(); !slices.Equal(got, want) {
		t.Fatalf("steps %v, want %v", got, want)
	}
	// The whole first change goes: the goals to Trash, the number the call logged with its goal.
	if out := e.undoChange(cs, made.ActionID); out.Undone == 0 {
		t.Fatalf("undo of the creates: %+v", out)
	}
}

// A list's goal is what a task put into it becomes a step of; taken off, a new task is a step of none.
func TestListsGoal(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	cs := e.connect(a.token, "")
	goal := e.change(cs, "manage_goals", obj{"create": []obj{{"title": "Move house"}}}).Done[0].ID
	e.change(cs, "manage_lists", obj{"create": []obj{{"name": "Home", "goal": "Move house"}}})
	if got := e.create(cs, []map[string]any{{"title": "Boxes", "list": "Home"}}); e.stored(got.Done[0].ID).GoalID == nil || e.stored(got.Done[0].ID).GoalID.String() != goal {
		t.Fatalf("a task of the list: %+v", got.Done[0])
	}
	off := e.change(cs, "manage_lists", obj{"update": []obj{{"list": "Home", "goal": ""}}})
	if got := e.create(cs, []map[string]any{{"title": "Van", "list": "Home"}}); e.stored(got.Done[0].ID).GoalID != nil {
		t.Fatalf("after it was taken off: %+v", got.Done[0])
	}
	e.undoChange(cs, off.ActionID)
	if n := e.count(`SELECT count(*) FROM list WHERE workspace_id = $1 AND goal_id = $2`, a.ws, uuid.MustParse(goal)); n != 1 {
		t.Fatal("want the list's goal back")
	}
}

func TestLifePagesInFull(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a, cs := e.person()
	names := func(collection, field string) string {
		rows, err := e.pool.Query(e.ctx, `SELECT data::jsonb->>$3 FROM life_record WHERE workspace_id = $1 AND collection = $2 ORDER BY (data::jsonb->>'_o')::float8`, a.ws, collection, field)
		if err != nil {
			t.Fatal(err)
		}
		defer rows.Close()
		var out []string
		for rows.Next() {
			var s *string
			if err := rows.Scan(&s); err != nil {
				t.Fatal(err)
			}
			if s != nil {
				out = append(out, *s)
			}
		}
		return strings.Join(out, " ")
	}
	e.call(cs, "update_habits", obj{"create": []obj{{"name": "Run", "color": "violet", "flower": "spire"}, {"name": "Read"}, {"name": "Draw"}}})
	moved := e.habits(cs, "update_habits", obj{"update": []obj{{"habit": "Draw", "before": "Run", "color": "red"}}, "breaths": 3})
	if got := names("habits", "name"); got != "Draw Run Read" || !strings.Contains(names("habits", "flower"), "spire") || !strings.HasPrefix(names("habits", "c"), "#d9776a #9a7fc4") {
		t.Fatalf("habits %q, %q, %q", got, names("habits", "flower"), names("habits", "c"))
	}
	if got := names("doc", "breaths"); got != "3" {
		t.Fatalf("breaths %q", got)
	}
	e.undoChange(cs, moved.ActionID)
	if got := names("habits", "name"); got != "Run Read Draw" {
		t.Fatalf("habits undone %q", got)
	}

	e.call(cs, "manage_books", obj{"create": []obj{{"title": "A"}, {"title": "B"}, {"title": "C", "shelf": "reading"}}})
	e.call(cs, "manage_books", obj{"update": []obj{{"book": "B", "before": "A"}, {"book": "C", "shelf": "want", "after": "B"}}})
	if got := strings.ReplaceAll(names("books", "title"), " ", ""); got != "BCA" {
		t.Fatalf("books %q", got)
	}

	e.accounts(cs, obj{"name": "Cash", "kind": "cash", "currency": "EUR", "balance": 100}, obj{"name": "Card", "kind": "card", "currency": "USD", "balance": 50})
	e.record(cs, []map[string]any{{"kind": "expense", "amount": 10, "name": "Bread", "category": "food", "account": "Cash"},
		{"kind": "transfer", "account": "Cash", "to_account": "Card", "amount": 8, "received": 10}})
	m := e.money(cs, "get_money", nil)
	entry := func(kind string) entryAnswer {
		i := slices.IndexFunc(m.Entries, func(x entryAnswer) bool { return x.Kind == kind })
		if i < 0 {
			t.Fatalf("no %s among %+v", kind, m.Entries)
		}
		return m.Entries[i]
	}
	if got := e.refusal(cs, "manage_money", obj{"update_entries": []obj{{"id": entry("transfer").ID, "amount": 16}}}); !strings.Contains(got, "give received too") {
		t.Fatalf("a transfer between currencies: %q", got)
	}
	e.money(cs, "manage_money", obj{"update_entries": []obj{{"id": entry("transfer").ID, "amount": 16, "received": 20}, {"id": entry("expense").ID, "account": "Card", "amount": 12}}})
	if cash, card := e.balance(cs, "Cash"), e.balance(cs, "Card"); cash != 84 || card != 58 {
		t.Fatalf("Cash %v, Card %v; want 84 and 58", cash, card)
	}
	rates := e.money(cs, "manage_money", obj{"rates": []obj{{"from": "EUR", "to": "USD", "rate": 2}}, "update_accounts": []obj{{"account": "Card", "before": "Cash"}},
		"categories": []obj{{"name": "Dog", "picture": "🐕", "color": "brown", "before": "Food"}, {"category": "Fun", "picture": "🎲"}}})
	if got := names("accounts", "name"); got != "Card Cash" {
		t.Fatalf("accounts %q", got)
	}
	m = e.money(cs, "get_money", nil)
	if got := names("budgets", "name"); !strings.HasPrefix(got, "Home Dog Food") || !strings.Contains(names("budgets", "icon"), "🎲") {
		t.Fatalf("categories %q", got)
	}
	e.undoChange(cs, rates.ActionID)
	if got := names("accounts", "name"); got != "Cash Card" || e.count(`SELECT count(*) FROM life_record WHERE workspace_id = $1 AND key = 'rates'`, a.ws) != 0 {
		t.Fatalf("undone %q", got)
	}
	e.call(cs, "remove_life_items", obj{"accounts": []string{"Card"}})
	if got := e.refusal(cs, "manage_money", obj{"update_accounts": []obj{{"account": "Card", "name": "X"}}}); !strings.Contains(got, "no account") {
		t.Fatalf("a closed account: %q", got)
	}
	if e.money(cs, "manage_money", obj{"update_accounts": []obj{{"account": "Card", "reopen": true}}}); e.balance(cs, "Card") != 58 {
		t.Fatal("want Card open with what was on it")
	}

	goal := e.change(cs, "manage_goals", obj{"create": []obj{{"title": "Run far"}}}).Done[0].ID
	var pages struct {
		ActionID string `json:"action_id"`
		Pins     []struct {
			ID    string
			X, Y  float64
			Width float64
		}
		CheckIn struct {
			Done  bool
			Focus []string
		} `json:"check_in"`
	}
	e.read(cs, "manage_life_pages", obj{"create_pins": []obj{{"words": "Breathe"}, {"words": "Smile"}}, "countdown": obj{"title": "Trip", "date": "2027-02-01", "picture": "japan"},
		"check_in": obj{"focus": []string{"Run far"}, "done": true}}, &pages)
	if !pages.CheckIn.Done || !slices.Equal(pages.CheckIn.Focus, []string{goal}) || names("doc", "pic") != "japan" || names("doc", "checkIns") != "1" {
		t.Fatalf("pages %+v", pages)
	}
	pin := pages.Pins[0].ID
	e.read(cs, "manage_life_pages", obj{"update_pins": []obj{{"id": pin, "x": 50, "y": 300, "width": 30, "tilt": -2, "raise": true}}}, &pages)
	if pages.Pins[0].X != 50 || pages.Pins[0].Y != 300 || pages.Pins[0].Width != 30 || names("board", "words") != "Smile Breathe" {
		t.Fatalf("the pin %+v", pages.Pins)
	}
	if got := e.refusal(cs, "manage_life_pages", obj{"update_pins": []obj{{"id": pin, "width": 80}}}); !strings.Contains(got, "from 9 to 46") {
		t.Fatalf("too wide: %q", got)
	}
}
